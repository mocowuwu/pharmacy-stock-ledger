"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { filled } from "./form";
import { Icon } from "./icons";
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
 * A list: columns in grey, one line to a row, the whole row opening the record.
 * On a narrow box each row stands as a card (see `.records`).
 */
export function Records({ columns, rows, empty, foot }: { columns: readonly Column[]; rows: readonly Row[]; empty: ReactNode; foot?: ReactNode[] }) {
  if (rows.length === 0) return <p className="px-5 py-10 text-center text-sm text-muted italic">{empty}</p>;
  const first = (content: ReactNode, row?: Row) => {
    if (row?.href) return <Link href={row.href} className="open">{content}</Link>;
    if (row?.onOpen) return <button type="button" className="open text-left" onClick={(e) => row.onOpen!({ x: e.clientX, y: e.clientY })}>{content}</button>;
    return content;
  };
  const cell = (content: ReactNode, i: number, row?: Row) => (
    <td key={i} data-label={i === 0 ? "" : columns[i].label} className={columns[i].end ? "end" : columns[i].wide ? "wide" : undefined}>
      {i === 0 && row?.lead ? <span className="flex min-w-0 items-center gap-3">{row.lead}{first(content, row)}</span> : i === 0 ? first(content, row) : content}
    </td>
  );
  return (
    <div className="@container">
      <table className="records">
        <thead><tr>{columns.map((c, i) => <th key={i} scope="col" className={c.end ? "end" : undefined}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.key} className={row.faint ? "text-faint" : undefined}>{row.cells.map((c, i) => cell(c, i, row))}</tr>)}</tbody>
        {foot && <tfoot><tr className="font-medium">{foot.map((c, i) => cell(c, i))}</tr></tfoot>}
      </table>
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
