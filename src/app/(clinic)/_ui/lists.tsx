"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { compareShown } from "@/lib/format/sort";
import { filled } from "./form";
import { Icon } from "./icons";
import { useRemembered } from "./remembered";
import { iconButton } from "./styles";

/** Changes the address, which is what the list reads. No button to press: a list answers as it is asked. */
export function useFilter() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [busy, start] = useTransition();
  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    // Page three of another list is not somewhere to land.
    for (const place of ["page", "before"]) if (!(place in changes)) next.delete(place);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const text = next.toString();
    start(() => router.replace(text ? `${path}?${text}` : path, { scroll: false }));
  };
  return { params, set, busy };
}

/** The grey search field at the head of a list. */
export function SearchBox({ placeholder, name = "q", className = "" }: { placeholder: string; name?: string; className?: string }) {
  const t = useTranslations();
  const { params, set, busy } = useFilter();
  const now = params.get(name) ?? "";
  const [text, setText] = useState(now);
  const asked = useRef(now);
  const latest = useRef(set);
  useEffect(() => { latest.current = set; });
  useEffect(() => {
    if (text.trim() === asked.current) return;
    const timer = setTimeout(() => { asked.current = text.trim(); latest.current({ [name]: text.trim() || null }); }, 250);
    return () => clearTimeout(timer);
  }, [text, name]);
  return (
    <span className={`relative flex min-w-0 ${className || "w-full sm:w-72"}`}>
      <Icon name="search" size={18} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-foreground" />
      <input
        type="text" inputMode="search" enterKeyHint="search" value={text} onChange={(e) => setText(e.target.value)}
        placeholder={placeholder} aria-label={placeholder} className={`${filled} w-full px-9 ${busy ? "opacity-70" : ""}`}
      />
      {text && (
        <button type="button" aria-label={t("clinic.clear")} onClick={() => setText("")} className="absolute top-1/2 right-0 flex h-full w-9 -translate-y-1/2 items-center justify-center">
          <Icon name="close" size={16} />
        </button>
      )}
    </span>
  );
}

/** A filter that applies when it is chosen. `usual` is what an address without it means. */
export function FilterSelect({ name, label, options, usual = "", also }: {
  name: string; label: string; options: ReadonlyArray<{ value: string; label: string }>; usual?: string;
  /** Other parts of the address this one makes meaningless. */
  also?: Record<string, null>;
}) {
  const { params, set } = useFilter();
  return (
    <select
      value={params.get(name) ?? usual} aria-label={label} className={`${filled} max-w-52 min-w-0 cursor-pointer`}
      onChange={(e) => set({ ...also, [name]: e.target.value === usual ? null : e.target.value })}
    >
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function FilterDate({ name, label, usual }: { name: string; label: string; usual: string }) {
  const { params, set } = useFilter();
  return (
    <input
      type="date" value={params.get(name) ?? usual} aria-label={label} className={`${filled} min-w-0`}
      onChange={(e) => { if (e.target.value) set({ [name]: e.target.value }); }}
    />
  );
}

/**
 * The days a list covers: a usual stretch by name, or two dates. What is chosen
 * applies at once, and stays in the address so it can be sent or downloaded.
 */
export function RangeFilter({ preset, from, to, options }: { preset: string; from: string; to: string; options: ReadonlyArray<{ value: string; label: string }> }) {
  const t = useTranslations();
  const { set, busy } = useFilter();
  const day = (name: "from" | "to", value: string) => (
    <input
      key={value} type="date" defaultValue={value} aria-label={t(`reports.${name}`)} className={`${filled} min-w-0`}
      onChange={(e) => { if (/^[12]\d{3}-/u.test(e.target.value)) set({ from, to, [name]: e.target.value, preset: null }); }}
    />
  );
  return (
    <span className={`flex flex-wrap items-center gap-x-1.5 gap-y-2 ${busy ? "opacity-70" : ""}`}>
      <select value={preset} aria-label={t("reports.range")} className={`${filled} cursor-pointer`} onChange={(e) => { if (e.target.value !== "custom") set({ preset: e.target.value, from: null, to: null }); }}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        {!options.some((o) => o.value === preset) && <option value={preset}>{t("clinic.ownDates")}</option>}
      </select>
      {day("from", from)}<span aria-hidden="true">–</span>{day("to", to)}
    </span>
  );
}

/** The tick box before a row's name. */
export function Tick({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <label className="-my-1.5 -ml-2 flex h-11 w-9 shrink-0 cursor-pointer items-center justify-center print:hidden">
      <input type="checkbox" checked={checked} aria-label={label} className="h-5 w-5 accent-[var(--accent)] pointer-fine:h-[1.125rem] pointer-fine:w-[1.125rem]" onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export type Column = {
  label: string; end?: boolean;
  /** Left out where rows stand as cards, because the card says it already. */
  wide?: boolean;
};
export type Row = {
  key: string; href?: string; cells: ReactNode[]; faint?: boolean;
  /** Opens a small window where it was pressed, for a row that has no page of its own. */
  onOpen?: (at: { x: number; y: number }) => void;
  /** Before the name: a tick box, a picture. */
  lead?: ReactNode;
};

/**
 * The words each row shows, by row key: what a list is sorted and searched by.
 * Read off the page, because a cell may be a tag or a component drawn on the
 * server, whose words are not in the element handed over.
 */
function useShownWords() {
  const [body, ref] = useState<HTMLTableSectionElement | null>(null);
  const [seen, setSeen] = useState("{}");
  useEffect(() => {
    if (!body) return;
    const read = () => setSeen(JSON.stringify(Object.fromEntries([...body.rows].map((row) => [row.dataset.key, [...row.cells].map((cell) => {
      // A tick box or a picture before the name is not part of it.
      const lead = cell.querySelector("[data-lead]")?.textContent ?? "";
      return (cell.textContent ?? "").slice(lead.length).replace(/\s+/gu, " ").trim();
    })]))));
    const frame = requestAnimationFrame(read);
    const watch = new MutationObserver(read);
    watch.observe(body, { subtree: true, childList: true, characterData: true });
    return () => { cancelAnimationFrame(frame); watch.disconnect(); };
  }, [body]);
  return [ref, JSON.parse(seen) as Record<string, string[] | undefined>] as const;
}

/** A list this long gets a box to find a row in it. */
const FIND_FROM = 10;

/**
 * A list: columns in grey, one line to a row, the whole row opening the record.
 * On a narrow box each row stands as a card (see `.records`).
 */
export function Records({ columns, rows, empty, foot, sortable = true, find = true }: {
  columns: readonly Column[]; rows: readonly Row[]; empty: ReactNode; foot?: ReactNode[];
  /** Off where the list comes a page at a time: sorting one page would mislead. */
  sortable?: boolean;
  /** Off where the screen has a search of its own. */
  find?: boolean;
}) {
  const t = useTranslations();
  // Each list of each screen keeps its own, by what its columns are called.
  const [kept, keep] = useRemembered(`sort.${usePathname()}.${columns.map((c) => c.label).join("|")}`);
  const [column, direction] = (kept ?? "").split(":").map(Number);
  const order = kept ? { column: column!, direction: direction as 1 | -1 } : null;
  const setOrder = (next: { column: number; direction: 1 | -1 } | null) => keep(next ? `${next.column}:${next.direction}` : "");
  const [sought, setSought] = useState("");
  const [body, texts] = useShownWords();
  if (rows.length === 0) return <p className="px-5 py-10 text-center text-sm text-muted italic">{empty}</p>;
  const words = (row: Row, column: number) => texts[row.key]?.[column] ?? "";
  // A column is worth sorting when its rows do not all say the same.
  const sorts = columns.map((c, i) => sortable && c.label !== "" && new Set(rows.map((r) => words(r, i))).size > 1);
  const sorted = order && sorts[order.column]
    ? [...rows].sort((a, b) => compareShown(words(a, order.column), words(b, order.column), order.direction))
    : rows;
  // A foot adds up every row, so those lists are not narrowed.
  const finds = find && !foot && rows.length >= FIND_FROM;
  const term = finds ? sought.trim().toLocaleLowerCase() : "";
  const out = (row: Row) => term !== "" && !(texts[row.key] ?? []).join(" ").toLocaleLowerCase().includes(term);
  const left = rows.filter((r) => !out(r)).length;
  // Up, down, then back to the order the list came in.
  const turn = (column: number) => setOrder(order?.column !== column ? { column, direction: 1 } : order.direction === 1 ? { column, direction: -1 } : null);
  const first = (content: ReactNode, row?: Row) => {
    if (row?.href) return <Link prefetch={false} href={row.href} className="open">{content}</Link>;
    if (row?.onOpen) return <button type="button" className="open text-left" onClick={(e) => row.onOpen!({ x: e.clientX, y: e.clientY })}>{content}</button>;
    return content;
  };
  const cell = (content: ReactNode, i: number, row?: Row) => (
    <td key={i} data-label={i === 0 ? "" : columns[i].label} className={columns[i].end ? "end" : columns[i].wide ? "wide" : undefined}>
      {i === 0 && row?.lead ? <span className="flex min-w-0 items-center gap-3"><span data-lead className="contents">{row.lead}</span>{first(content, row)}</span> : i === 0 ? first(content, row) : content}
    </td>
  );
  return (
    <div className="@container">
      {(finds || (rows.length > 1 && sorts.some(Boolean))) && (
        <div className={`flex flex-wrap items-center gap-2 px-4 py-2 print:hidden ${finds ? "" : "@[44rem]:hidden"}`}>
          {finds && <input type="search" value={sought} onChange={(e) => setSought(e.target.value)} placeholder={t("clinic.list.find")} aria-label={t("clinic.list.find")} className={`${filled} w-full @[44rem]:w-72`} />}
          {term && <span className="text-sm text-muted tabular" aria-live="polite">{t("clinic.list.found", { n: left, total: rows.length })}</span>}
          {/* Cards have no column heads to press. */}
          {sorts.some(Boolean) && (
            <select
              value={order ? `${order.column}:${order.direction}` : ""} aria-label={t("clinic.list.sortBy")} className={`${filled} ml-auto max-w-full @[44rem]:hidden`}
              onChange={(e) => { const [column, direction] = e.target.value.split(":").map(Number); setOrder(e.target.value ? { column: column!, direction: direction as 1 | -1 } : null); }}
            >
              <option value="">{t("clinic.list.sortBy")}</option>
              {columns.flatMap((c, i) => (sorts[i] ? ([1, -1] as const).map((d) => <option key={`${i}:${d}`} value={`${i}:${d}`}>{c.label} {d === 1 ? "↑" : "↓"}</option>) : []))}
            </select>
          )}
        </div>
      )}
      <table className="records">
        <thead><tr>{columns.map((c, i) => {
          const on = order?.column === i ? order.direction : 0;
          return (
            <th key={i} scope="col" className={c.end ? "end" : undefined} aria-sort={on === 1 ? "ascending" : on === -1 ? "descending" : undefined}>
              {sorts[i] ? <button type="button" className={`inline-flex items-center gap-1 hover:text-foreground ${on ? "text-foreground" : ""}`} onClick={() => turn(i)}>{c.label}<span aria-hidden="true" className={on ? "" : "opacity-40"}>{on === 1 ? "↑" : on === -1 ? "↓" : "↕"}</span></button> : c.label}
            </th>
          );
        })}</tr></thead>
        {/* Hidden on screen only: paper still gets every row, and a field in a hidden row still sends. */}
        <tbody ref={body}>{sorted.map((row) => <tr key={row.key} data-key={row.key} data-out={out(row) || undefined} className={row.faint ? "text-faint" : undefined}>{row.cells.map((c, i) => cell(c, i, row))}</tr>)}</tbody>
        {foot && <tfoot><tr className="font-medium">{foot.map((c, i) => cell(c, i))}</tr></tfoot>}
      </table>
      {term && left === 0 && <p className="px-5 py-8 text-center text-sm text-muted italic">{t("clinic.list.noneFound")}</p>}
    </div>
  );
}

/** Which page of a long list this is. */
export function Pager({ page, pages }: { page: number; pages: number }) {
  const t = useTranslations();
  const { set, busy } = useFilter();
  if (pages <= 1) return null;
  const go = (to: number) => set({ page: to > 1 ? String(to) : null });
  return (
    <nav className="flex items-center justify-center gap-2 p-3 text-sm print:hidden">
      <button type="button" className={iconButton} disabled={busy || page <= 1} aria-label={t("clinic.book.previous")} onClick={() => go(page - 1)}><Icon name="left" /></button>
      <span className="tabular text-muted">{t("clinic.page", { page, pages })}</span>
      <button type="button" className={iconButton} disabled={busy || page >= pages} aria-label={t("clinic.book.next")} onClick={() => go(page + 1)}><Icon name="right" /></button>
    </nav>
  );
}
