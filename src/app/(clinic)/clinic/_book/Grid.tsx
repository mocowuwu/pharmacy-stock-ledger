"use client";

import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatClock, isoWeekday } from "@/lib/attendance/schedule";
import { Icon } from "../../_ui/icons";
import { shortDay, weekdayName } from "../../_ui/time";
import { inkOn, lanes, spotOf, type Book, type BookBlock, type BookTile, type BookView, type MovingTile, type Slot, type Spot } from "./shared";

/** Pixels an hour takes. Fifteen minutes stays tall enough to read one line. */
const HOUR = 84;
/** The day, and under it whose column it is. */
const HEAD = 64;

type Shift = { start: number; end: number; breakStart?: number | null; breakEnd?: number | null };
type Column = { key: string; day: string; employeeId: string | null; resourceId?: string; label: string; tiles: BookTile[]; blocks: BookBlock[]; shift: Shift | null; closed: string | null; /** The clinic this person is at that day instead of this one. */ elsewhere?: string };

export function Grid({
  book, view, dayStart, dayEnd, slot, today, nowMinute, moving, onSlot, onTile, onBlock, onDrop, onDrag,
}: {
  book: Book;
  view: BookView;
  dayStart: number;
  dayEnd: number;
  slot: number;
  today: string;
  nowMinute: number;
  /** Something is being moved: a click on the book puts it down there. */
  moving: MovingTile | null;
  onSlot: (slot: Slot, at: Spot) => void;
  onTile: (tile: BookTile, at: Spot) => void;
  onBlock: (block: BookBlock) => void;
  onDrop: (slot: Slot) => void;
  onDrag: (tile: BookTile | null) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ key: string; minute: number } | null>(null);
  const only = book.employees.length === 1 ? book.employees[0] : null;

  const first = book.days[0];
  const columns: Column[] = view === "rooms"
    ? book.rooms.map((r) => ({
        key: r.id, day: first.day, employeeId: null, resourceId: r.id, label: r.name, closed: first.closed,
        tiles: book.tiles.filter((x) => x.resourceId === r.id),
        blocks: book.blocks.filter((x) => x.resourceId === r.id),
        shift: r.hours[first.day] === undefined ? { start: dayStart, end: dayEnd } : r.hours[first.day]!,
      }))
    : view === "day"
      ? book.employees.map((e) => ({
          key: e.id, day: first.day, employeeId: e.id, label: e.name, closed: first.closed, elsewhere: first.elsewhere[e.id],
          tiles: book.tiles.filter((x) => x.employeeId === e.id),
          blocks: book.blocks.filter((x) => x.employeeId === e.id),
          shift: first.shifts[e.id],
        }))
      : book.days.map((d) => ({
          key: d.day, day: d.day, employeeId: only?.id ?? null, label: shortDay(d.day, locale), closed: d.closed, elsewhere: only ? d.elsewhere[only.id] : undefined,
          tiles: book.tiles.filter((x) => x.day === d.day),
          blocks: book.blocks.filter((x) => x.day === d.day && x.employeeId != null),
          shift: span(book.employees.map((e) => d.shifts[e.id])),
        }));

  // Anything booked outside the clinic's hours still has to be visible.
  const all = [...book.tiles, ...book.blocks];
  const from = Math.floor(Math.min(dayStart, ...all.map((x) => x.start)) / 60) * 60;
  const to = Math.min(1440, Math.ceil(Math.max(dayEnd, ...all.map((x) => x.start + x.minutes)) / 60) * 60);
  const y = (minute: number) => ((minute - from) / 60) * HOUR;
  const hours = Array.from({ length: (to - from) / 60 }, (_, i) => from + i * 60);

  // Opens on the working morning, or on now, rather than on midnight.
  const showsToday = book.days.some((d) => d.day === today);
  useEffect(() => {
    const target = showsToday ? nowMinute - 60 : dayStart;
    scroller.current?.scrollTo({ top: Math.max(0, ((target - from) / 60) * HOUR) });
    // Once per day shown: a refresh must not pull the page from under a reader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.days[0].day, view]);

  const minuteAt = (event: { clientY: number; currentTarget: Element }) => {
    const top = event.currentTarget.getBoundingClientRect().top;
    const raw = from + ((event.clientY - top) / HOUR) * 60;
    return Math.max(from, Math.min(to - slot, Math.floor(raw / slot) * slot));
  };
  const lines: CSSProperties = {
    backgroundImage: `repeating-linear-gradient(to bottom, #ececec 0 1px, transparent 1px ${(slot / 60) * HOUR}px)`,
  };
  const dayLabel = (day: string, on: boolean) => (
    <span className={`flex flex-col text-[0.8125rem] leading-tight ${on ? "text-accent" : "text-foreground"}`}><span>{weekdayName(isoWeekday(day), locale)}</span><span className="tabular">{Number(day.slice(8))}</span></span>
  );

  if (columns.length === 0) {
    return <p className="p-10 text-center text-muted">{t(view === "rooms" ? "clinic.room.none" : "clinic.book.noEmployees")}</p>;
  }
  return (
    <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto overscroll-contain bg-surface print:overflow-visible">
      <div className="flex min-w-max">
        <div className="sticky left-0 z-20 w-13 shrink-0 bg-surface sm:w-16">
          <div className="sticky top-0 z-10 bg-surface" style={{ height: HEAD }} />
          <div className="relative" style={{ height: y(to) }}>
            {hours.map((h) => (
              <span key={h} className="tabular absolute right-2 text-[0.8125rem] sm:right-3" style={{ top: y(h) - (h === from ? 3 : 9) }}>{formatClock(h)}</span>
            ))}
          </div>
        </div>
        {columns.map((column, i) => (
          <div key={column.key} className="flex-1" style={{ minWidth: columns.length > 4 ? 150 : 180 }}>
            <div className="sticky top-0 z-10 flex flex-col bg-surface" style={{ height: HEAD }}>
              <div className="flex h-10 items-end pb-1 pl-0.5">{(view === "week" || i === 0) && dayLabel(column.day, view !== "week" || column.day === today)}</div>
              <div className={`flex min-h-0 flex-1 items-center justify-center border-y border-l border-line px-2 text-[0.8125rem] font-bold ${i === columns.length - 1 ? "border-r" : ""}`}>
                <span className="truncate">{view === "week" ? (only?.name ?? "") : column.label}</span>
              </div>
            </div>
            <div
              className={`relative border-l border-line ${i === columns.length - 1 ? "border-r" : ""} ${moving ? "cursor-copy" : "cursor-pointer"}`} style={{ height: y(to), ...lines }}
              onClick={(e) => {
                const at = { day: column.day, minute: minuteAt(e), employeeId: column.employeeId, resourceId: column.resourceId };
                if (moving) onDrop(at);
                else onSlot(at, spotOf(e));
              }}
              onMouseMove={(e) => setHover({ key: column.key, minute: minuteAt(e) })}
              onMouseLeave={() => setHover(null)}
              onDragOver={(e: DragEvent<HTMLDivElement>) => {
                e.preventDefault();
                setHover({ key: column.key, minute: minuteAt(e) });
              }}
              onDrop={(e) => {
                e.preventDefault();
                setHover(null);
                onDrop({ day: column.day, minute: minuteAt(e), employeeId: column.employeeId, resourceId: column.resourceId });
              }}
            >
              <Off from={from} to={to} shift={column.shift} y={y} />
              {column.closed != null && (
                <p className="pointer-events-none sticky top-20 z-[1] mx-1 rounded-sm bg-surface px-2 py-1 text-center text-xs font-semibold text-muted shadow-[var(--shadow-card)]">
                  {column.closed ? t("clinic.book.closedFor", { reason: column.closed }) : t("clinic.employee.closed")}
                </p>
              )}
              {column.closed == null && column.elsewhere && (
                <p className="pointer-events-none sticky top-20 z-[1] mx-1 rounded-sm bg-surface px-2 py-1 text-center text-xs font-semibold text-muted shadow-[var(--shadow-card)]">{t("clinic.branch.at", { name: column.elsewhere })}</p>
              )}
              {hours.map((h) => <div key={h} className="pointer-events-none absolute inset-x-0 h-px bg-line" style={{ top: y(h) }} />)}
              {hover?.key === column.key && (
                <div className="pointer-events-none absolute inset-x-0.5 rounded-sm border border-accent bg-accent-soft/80 px-1.5 text-xs font-medium text-accent" style={{ top: y(hover.minute), height: ((moving?.minutes ?? slot) / 60) * HOUR }}>
                  {formatClock(hover.minute)}
                </div>
              )}
              {column.blocks.map((block) => (
                <button
                  key={block.id} type="button"
                  onClick={(e) => { e.stopPropagation(); onBlock(block); }}
                  className="absolute inset-x-0.5 overflow-hidden rounded-sm border border-faint/50 bg-surface-2 px-2 py-0.5 text-left text-xs text-muted"
                  style={{
                    top: y(block.start), height: (block.minutes / 60) * HOUR - 1,
                    backgroundImage: "repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in oklab, var(--faint) 22%, transparent) 6px 7px)",
                  }}
                >
                  <span className="font-semibold">{block.description || t("clinic.book.blocked")}</span>
                </button>
              ))}
              {lanes(column.tiles).map(({ tile, lane, of }) => (
                <Tile
                  key={tile.lineId} tile={tile} y={y} lane={lane} of={of}
                  person={view !== "day" && !only ? (book.employees.find((e) => e.id === tile.employeeId)?.name ?? null) : null}
                  dimmed={moving?.ticketId === tile.ticketId}
                  onOpen={(at) => onTile(tile, at)} onDrag={onDrag}
                />
              ))}
              {column.day === today && nowMinute >= from && nowMinute <= to && (
                <div className="pointer-events-none absolute inset-x-0 z-[5] h-px bg-[#e53935]" style={{ top: y(nowMinute) }} />
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** From the first person in to the last one out, for a week column. */
function span(shifts: Array<Shift | null>): Shift | null {
  const on = shifts.filter((s) => s != null);
  return on.length ? { start: Math.min(...on.map((s) => s.start)), end: Math.max(...on.map((s) => s.end)) } : null;
}

function Off({ from, to, shift, y }: { from: number; to: number; shift: Column["shift"]; y: (m: number) => number }) {
  const parts = shift ? [[from, shift.start], [shift.breakStart ?? to, shift.breakEnd ?? to], [shift.end, to]] : [[from, to]];
  return parts
    .filter(([a, b]) => b > a)
    .map(([a, b]) => <div key={a} className="pointer-events-none absolute inset-x-0 bg-off-hours" style={{ top: y(a), height: y(b) - y(a) }} />);
}

function Tile({ tile, y, lane, of, person, dimmed, onOpen, onDrag }: {
  tile: BookTile; y: (m: number) => number; lane: number; of: number; person: string | null; dimmed: boolean;
  onOpen: (at: Spot) => void; onDrag: (tile: BookTile | null) => void;
}) {
  const t = useTranslations();
  const open = tile.status === "scheduled" || tile.status === "checked_in";
  const requested = tile.status === "requested";
  const place = { left: `calc(${(lane / of) * 100}% + 2px)`, width: `calc(${100 / of}% - 4px)` };
  const height = (tile.minutes / 60) * HOUR - 2;
  const label = [`${formatClock(tile.start)} ${tile.clientName ?? t("clinic.book.walkIn")}`, tile.service, tile.type, t(`clinic.status.${tile.status}`)].filter(Boolean).join(", ");
  return (
    <>
      {tile.before > 0 && <Padding top={y(tile.start - tile.before)} minutes={tile.before} style={place} />}
      {tile.after > 0 && <Padding top={y(tile.start + tile.minutes)} minutes={tile.after} style={place} />}
      <button
        type="button" aria-label={label} title={label} draggable={open}
        onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", tile.ticketId); onDrag(tile); }}
        onDragEnd={() => onDrag(null)}
        onClick={(e) => { e.stopPropagation(); onOpen(spotOf(e)); }}
        className={`absolute flex flex-col overflow-hidden rounded-[2px] px-1.5 py-px text-left text-xs leading-snug ${
          requested ? "border border-dashed border-warning bg-warning-soft text-warning-ink" : tile.stripe ? "border-l-[6px]" : ""
        } ${dimmed ? "opacity-40" : ""} ${tile.status === "closed" ? "opacity-70" : ""}`}
        style={{
          top: y(tile.start) + 1, height, ...place,
          ...(requested ? {} : { backgroundColor: tile.color, color: inkOn(tile.color), borderColor: tile.stripe ?? undefined }),
        }}
      >
        <span className="flex items-center gap-1">
          <span className="truncate font-bold">{tile.clientName ?? t("clinic.book.walkIn")}</span>
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            {tile.status === "checked_in" && <Icon name="check" size={13} />}
            {tile.status === "closed" && <Icon name="checkout" size={13} />}
            {tile.confirmation !== "none" && tile.status === "scheduled" && <Icon name="phone" size={12} />}
            {tile.hasNotes && <Icon name="note" size={12} />}
            {tile.recurring && <Icon name="repeat" size={12} />}
            {tile.reminded && <Icon name="bell" size={12} />}
            {/* Said in the dialog too: a colour alone would tell some people nothing. */}
            {tile.forms !== "none" && (
              <span className={`flex h-4 w-4 items-center justify-center rounded-[3px] border border-white/70 ${tile.forms === "missing" ? "bg-critical text-white" : "bg-[#f3c623] text-[#17141f]"}`}>
                <Icon name="forms" size={11} />
              </span>
            )}
          </span>
        </span>
        {height > 30 && <span className="truncate italic">{tile.service}</span>}
        {height > 48 && <span className="tabular truncate italic">{formatClock(tile.start)}–{formatClock(tile.start + tile.minutes)}{tile.resource ? ` · ${tile.resource}` : ""}</span>}
        {height > 64 && person && <span className="truncate italic">{person}</span>}
      </button>
    </>
  );
}

function Padding({ top, minutes, style }: { top: number; minutes: number; style: CSSProperties }) {
  return <div className="pointer-events-none absolute rounded-sm bg-faint/35" style={{ top, height: (minutes / 60) * HOUR, ...style }} />;
}
