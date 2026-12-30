"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { formatMoney } from "@/lib/format/money";
import { searchProductsAction } from "../clinic/actions";
import { Icon } from "./icons";
import { iconButton } from "./styles";

export type Named = { id: string; name: string; price?: number };

/** Ticks out of a list, with a filter once the list is long. */
export function TickList({ options, value, onChange, label }: {
  options: readonly Named[]; value: readonly string[]; onChange: (ids: string[]) => void; label: string;
}) {
  const t = useTranslations();
  const [query, setQuery] = useState("");
  const text = query.trim().toLowerCase();
  const shown = options.filter((o) => value.includes(o.id) || o.name.toLowerCase().includes(text));
  if (options.length === 0) return <p className="text-sm text-muted">{t("clinic.service.nothingToPick")}</p>;
  return (
    <fieldset>
      <legend className="sr-only">{label}</legend>
      {options.length > 10 && <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} aria-label={`${t("common.search")}: ${label}`} className={`mb-1.5 ${inputClass}`} />}
      <div className="max-h-52 overflow-y-auto rounded border border-line px-3">
        {shown.map((o) => (
          <label key={o.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
            <input
              type="checkbox" checked={value.includes(o.id)} className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((id) => id !== o.id))}
            />
            <span className="min-w-0 flex-1">{o.name}</span>
            {o.price != null && <span className="tabular text-xs text-muted">{formatMoney(o.price)}</span>}
          </label>
        ))}
        {shown.length === 0 && <p className="py-3 text-sm text-muted">{t("clinic.checkout.noMatch")}</p>}
      </div>
    </fieldset>
  );
}

/** Finds a pharmacy item by name and hands it over. */
export function ProductSearch({ onPick, placeholder }: { onPick: (product: { id: string; name: string; price: number }) => void; placeholder?: string }) {
  const t = useTranslations();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Array<{ id: string; name: string; price: number }>>([]);
  const latest = useRef(0);
  const text = query.trim();
  useEffect(() => {
    const run = ++latest.current;
    const timer = setTimeout(async () => {
      const result = text.length >= 2 ? await searchProductsAction(text) : null;
      if (run === latest.current) setFound(result?.ok ? result.data : []);
    }, 200);
    return () => clearTimeout(timer);
  }, [text]);
  const label = placeholder ?? t("clinic.pick.product");
  return (
    <div>
      <div className="relative">
        <Icon name="search" size={18} className="pointer-events-none absolute top-3.5 left-3 text-faint" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={label} aria-label={label} className={`${inputClass} pl-10`} />
      </div>
      {found.length > 0 && (
        <ul className="mt-1 max-h-52 divide-y divide-rule overflow-y-auto rounded border border-line">
          {found.map((p) => (
            <li key={p.id}>
              <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 px-3 text-left text-sm hover:bg-accent-soft" onClick={() => { onPick(p); setQuery(""); }}>
                <span className="min-w-0">{p.name}</span><span className="tabular shrink-0 text-muted">{formatMoney(p.price)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Things with a count beside them: what a package or a membership holds. */
export function CountedList({ rows, onQty, onRemove, min = 1, extra }: {
  rows: ReadonlyArray<{ id: string; name: string; qty: number; note?: string }>;
  onQty: (id: string, qty: number) => void; onRemove: (id: string) => void; min?: number;
  extra?: (id: string) => React.ReactNode;
}) {
  const t = useTranslations();
  return (
    <ul className="flex flex-col divide-y divide-rule">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
          <input
            type="number" min={min} max={999} inputMode="numeric" value={r.qty} aria-label={`${t("common.quantity")}: ${r.name}`} className={`tabular w-20 ${inputBase}`}
            onChange={(e) => onQty(r.id, Math.max(min, Math.min(999, Math.trunc(Number(e.target.value) || min))))}
          />
          <span className="min-w-32 flex-1 text-sm">{r.name}{r.note && <span className="tabular block text-xs text-muted">{r.note}</span>}</span>
          {extra?.(r.id)}
          <button type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name: r.name })} onClick={() => onRemove(r.id)}><Icon name="trash" size={18} /></button>
        </li>
      ))}
    </ul>
  );
}

/** Adds one thing out of a list by choosing it. */
export function AddFrom({ options, onPick, label }: { options: readonly Named[]; onPick: (option: Named) => void; label: string }) {
  if (options.length === 0) return null;
  return (
    <select value="" aria-label={label} onChange={(e) => { const o = options.find((x) => x.id === e.target.value); if (o) onPick(o); }} className={inputClass}>
      <option value="">{label}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );
}
