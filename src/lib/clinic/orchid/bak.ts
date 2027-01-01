/**
 * Reads tables straight out of an uncompressed SQL Server backup, which is
 * what the Database.bak inside an Orchid backup is: the database's own 8 KB
 * pages one after another. There is no SQL Server on a clinic's PC to restore
 * it into.
 *
 * Only what Orchid uses is decoded. A table whose rows do not add up to the
 * count the database keeps for it is refused, never handed over short.
 */

const PAGE = 8192;

export class BakError extends Error {
  constructor(readonly reason: "not_a_backup" | "no_table" | "damaged" | "unsupported", detail = "") {
    super(detail ? `${reason}: ${detail}` : reason);
    this.name = "BakError";
  }
}

export type Value = string | number | boolean | Date | null;
export type Row = Record<string, Value>;

type Column = { name: string; type: number; length: number; scale: number; offset: number; nullbit: number; bitpos: number };

/** The catalogue's own tables, by their fixed object ids. */
const SYS = { rowsetcolumns: 4, hobtcolumns: 13, rowsets: 5, allocunits: 7, schobjs: 34, colpars: 41 } as const;

export function openBackup(bytes: Uint8Array) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.length < PAGE || buf.toString("latin1", 0, 4) !== "TAPE") throw new BakError("not_a_backup");

  // Pages sit on 512-byte boundaries somewhere after the backup's own headers.
  const pages = new Map<number, number>();
  const limit = Math.floor(buf.length / PAGE) + 8192;
  for (let at = 0; at + PAGE <= buf.length; ) {
    const type = buf[at + 1];
    const id = buf.readUInt32LE(at + 32);
    if (buf[at] === 1 && type >= 1 && type <= 20 && buf.readUInt16LE(at + 36) === 1 && id < limit) {
      if (!pages.has(id)) pages.set(id, at);
      at += PAGE;
    } else at += 512;
  }

  /** Data pages by the allocation unit that owns them. */
  const owned = new Map<bigint, number[]>();
  for (const at of pages.values()) {
    if (buf[at + 1] !== 1 || buf[at + 3] !== 0) continue;
    const unit = (BigInt(buf.readUInt16LE(at + 6)) << BigInt(48)) | (BigInt(buf.readUInt32LE(at + 24)) << BigInt(16));
    const list = owned.get(unit);
    if (list) list.push(at);
    else owned.set(unit, [at]);
  }

  const slot = (at: number, i: number) => {
    const offset = buf.readUInt16LE(at + PAGE - 2 - 2 * i);
    return offset >= 96 && offset < PAGE ? buf.subarray(at + offset, at + PAGE) : null;
  };

  /** Live rows on these pages: primary and forwarded records, never ghosts or stubs. */
  function* records(list: readonly number[] = []) {
    for (const at of list) {
      for (let i = 0; i < buf.readUInt16LE(at + 22); i++) {
        const record = slot(at, i);
        if (record && ((record[0] >> 1) & 7) <= 1) yield record;
      }
    }
  }

  const system = (objectId: number) => {
    const list: number[] = [];
    for (const at of pages.values()) if (buf[at + 1] === 1 && buf[at + 3] === 0 && buf.readUInt32LE(at + 24) === objectId) list.push(at);
    return records(list);
  };

  /** The variable-length part of a record: each cell, and whether it only points elsewhere. */
  function variable(record: Buffer) {
    if (!(record[0] & 0x20)) return [];
    const fixedEnd = record.readUInt16LE(2);
    let p = fixedEnd;
    if (record[0] & 0x10) p += 2 + Math.ceil(record.readUInt16LE(fixedEnd) / 8);
    const count = record.readUInt16LE(p);
    p += 2;
    let start = p + 2 * count;
    return Array.from({ length: count }, (_, i) => {
      const raw = record.readUInt16LE(p + 2 * i);
      const end = raw & 0x7fff;
      const cell = { bytes: record.subarray(start, end), pointer: (raw & 0x8000) !== 0 };
      start = end;
      return cell;
    });
  }

  const tables = new Map<string, number>();
  for (const r of system(SYS.schobjs)) {
    const name = variable(r)[0];
    if (name && r.toString("latin1", 17, 19) === "U ") tables.set(name.bytes.toString("utf16le"), r.readInt32LE(4));
  }
  if (tables.size === 0) throw new BakError("unsupported", "no tables found");

  const names = new Map<string, string>();
  for (const r of system(SYS.colpars)) {
    const name = variable(r)[0];
    if (name) names.set(`${r.readInt32LE(4)}.${r.readInt32LE(10)}`, name.bytes.toString("utf16le"));
  }

  /** An object's heap or clustered index: the rowsets and how many rows the database says they hold. */
  const rowsets = new Map<number, { ids: bigint[]; rows: number }>();
  for (const r of system(SYS.rowsets)) {
    if (r[12] !== 1 || r.readInt32LE(17) > 1) continue;
    const object = r.readInt32LE(13);
    const entry = rowsets.get(object) ?? { ids: [], rows: 0 };
    entry.ids.push(r.readBigInt64LE(4));
    entry.rows += Number(r.readBigInt64LE(31));
    rowsets.set(object, entry);
  }

  const units = new Map<bigint, bigint[]>();
  for (const r of system(SYS.allocunits)) {
    if (r[12] !== 1) continue; // in-row data
    const owner = r.readBigInt64LE(13);
    units.set(owner, [...(units.get(owner) ?? []), r.readBigInt64LE(4)]);
  }

  /** Where each column really is in a record, which is not the order they were declared in. */
  const hobt = new Map<string, Omit<Column, "name">>();
  for (const r of system(SYS.hobtcolumns)) {
    hobt.set(`${r.readBigInt64LE(4)}.${r.readInt32LE(12)}`, { type: r[22], length: r.readUInt16LE(23), scale: r[26], offset: r.readInt16LE(31), nullbit: r.readUInt16LE(37), bitpos: r[35] });
  }
  const layouts = new Map<bigint, Array<Omit<Column, "name"> & { id: number }>>();
  for (const r of system(SYS.rowsetcolumns)) {
    const rowset = r.readBigInt64LE(4);
    const column = hobt.get(`${rowset}.${r.readInt32LE(16)}`);
    if (!column) continue;
    const list = layouts.get(rowset) ?? [];
    list.push({ ...column, id: r.readInt32LE(12) });
    layouts.set(rowset, list);
  }

  /** A text or ntext value, kept on pages of its own behind a 16-byte pointer. */
  function blob(page: number, index: number, depth = 0): Buffer[] {
    const at = pages.get(page);
    const record = at === undefined || depth > 8 ? null : slot(at, index);
    if (!record) throw new BakError("damaged", "a long text is missing");
    const length = record.readUInt16LE(2);
    const kind = record.readUInt16LE(12);
    if (kind === 0) return [record.subarray(20, 20 + record.readUInt16LE(14))];
    if (kind === 3) return [record.subarray(14, length)];
    if (kind === 2 || kind === 5) {
      const links = record.readUInt16LE(16);
      const [start, size, ref] = kind === 2 ? [20, 16, 8] : [24, 12, 4];
      return Array.from({ length: links }, (_, i) => start + i * size).flatMap((p) => blob(record.readUInt32LE(p + ref), record.readUInt16LE(p + ref + 6), depth + 1));
    }
    throw new BakError("unsupported", `long text of kind ${kind}`);
  }

  function decode(column: Column, data: Buffer): Value {
    switch (column.type) {
      case 48: return data[0];
      case 52: return data.readInt16LE(0);
      case 56: return data.readInt32LE(0);
      case 127: return Number(data.readBigInt64LE(0));
      case 59: return data.readFloatLE(0);
      case 62: return data.readDoubleLE(0);
      // money: a plain 64-bit count of ten-thousandths
      case 60: return Number(data.readBigInt64LE(0)) / 10_000;
      case 122: return data.readInt32LE(0) / 10_000;
      case 106: case 108: {
        let value = 0;
        for (let i = data.length - 1; i >= 1; i--) value = value * 256 + data[i];
        return ((data[0] ? 1 : -1) * value) / 10 ** column.scale;
      }
      // Days since 1900-01-01 and three-hundredths of a second, with no timezone: kept as wall time in UTC.
      case 61: return new Date(Date.UTC(1900, 0, 1) + data.readInt32LE(4) * 86_400_000 + Math.round((data.readUInt32LE(0) * 10) / 3));
      case 58: return new Date(Date.UTC(1900, 0, 1) + data.readUInt16LE(2) * 86_400_000 + data.readUInt16LE(0) * 60_000);
      case 231: case 239: case 99: return data.toString("utf16le");
      case 167: case 175: case 35: return new TextDecoder("windows-1252").decode(data);
      default: return null; // binary, pictures, ids: nothing here is imported from them
    }
  }

  function cell(column: Column, record: Buffer, cells: ReturnType<typeof variable>): Value {
    const fixedEnd = record.readUInt16LE(2);
    if (record[0] & 0x10 && column.nullbit > 0) {
      const bit = column.nullbit - 1;
      if (bit >= record.readUInt16LE(fixedEnd)) return null;
      if (record[fixedEnd + 2 + (bit >> 3)] & (1 << (bit & 7))) return null;
    }
    if (column.offset >= 0) {
      if (column.type === 104) return (record[column.offset] & (1 << column.bitpos)) !== 0;
      const width = column.type === 106 || column.type === 108 ? (column.length & 0xff) <= 9 ? 5 : (column.length & 0xff) <= 19 ? 9 : (column.length & 0xff) <= 28 ? 13 : 17 : ({ 48: 1, 52: 2, 56: 4, 127: 8, 59: 4, 62: 8, 60: 8, 122: 4, 61: 8, 58: 4 } as Record<number, number>)[column.type] ?? column.length;
      return decode(column, record.subarray(column.offset, column.offset + width));
    }
    const at = cells[-column.offset - 1];
    if (!at) return decode(column, Buffer.alloc(0));
    if (!at.pointer) return decode(column, at.bytes);
    if ((column.type === 99 || column.type === 35) && at.bytes.length === 16) {
      return decode(column, Buffer.concat(blob(at.bytes.readUInt32LE(8), at.bytes.readUInt16LE(14))));
    }
    throw new BakError("unsupported", `${column.name} is stored off the page`);
  }

  return {
    tables: [...tables.keys()],
    /** Every row of a table, with only the columns asked for. */
    read<K extends string>(table: string, wanted: readonly K[]): Array<Record<K, Value>> {
      const object = tables.get(table);
      if (object === undefined) throw new BakError("no_table", table);
      const rowset = rowsets.get(object);
      if (!rowset) throw new BakError("damaged", table);
      const out: Array<Record<K, Value>> = [];
      for (const id of rowset.ids) {
        const all = (layouts.get(id) ?? []).map((c) => ({ ...c, name: names.get(`${object}.${c.id}`) ?? "" }));
        const columns = wanted.map((name) => {
          const found = all.find((c) => c.name.toLowerCase() === name.toLowerCase());
          if (!found) throw new BakError("unsupported", `${table} has no ${name}`);
          return [name, found] as const;
        });
        for (const unit of units.get(id) ?? []) {
          for (const record of records(owned.get(unit))) {
            const cells = variable(record);
            out.push(Object.fromEntries(columns.map(([name, column]) => [name, cell(column, record, cells)])) as Record<K, Value>);
          }
        }
      }
      if (out.length !== rowset.rows) throw new BakError("damaged", `${table}: ${out.length} of ${rowset.rows} rows`);
      return out;
    },
    /** For looking around: a table's column names and types. */
    columns(table: string) {
      const object = tables.get(table);
      const id = object === undefined ? undefined : rowsets.get(object)?.ids[0];
      return id === undefined ? [] : (layouts.get(id) ?? []).map((c) => ({ ...c, name: names.get(`${object}.${c.id}`) ?? "" }));
    },
  };
}

export type Backup = ReturnType<typeof openBackup>;
