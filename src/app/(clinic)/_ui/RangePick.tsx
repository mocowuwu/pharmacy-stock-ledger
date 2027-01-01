"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatDate } from "@/lib/format/date";
import { Icon } from "./icons";
import { Dialog } from "./parts";
import { outline } from "./styles";
import { longDay } from "./time";

export type Days = { preset: string; from: string; to: string };

/**
 * The days a screen covers, as one box that opens a small window: a usual
 * stretch by name, or two dates of one's own.
 */
export function RangePick({ label, value, options, onPick, icon = false, className }: {
  label: string; value: Days; options: ReadonlyArray<{ value: string; label: string }>; onPick: (days: Days | { preset: string }) => void; icon?: boolean; className: string;
}) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [own, setOwn] = useState(value);
  const named = options.find((o) => o.value === value.preset);
  const text = value.from === value.to ? longDay(value.from, locale) : `${formatDate(value.from, locale)} – ${formatDate(value.to, locale)}`;
  const pick = (days: Days | { preset: string }) => { setAt(null); onPick(days); };
  const day = (name: "from" | "to") => (
    <Field label={t(`reports.${name}`)}><input type="date" value={own[name]} onChange={(e) => { if (e.target.value) setOwn({ ...own, [name]: e.target.value }); }} className={inputClass} /></Field>
  );
  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-label={`${label}: ${text}`} className={`inline-flex items-center justify-between gap-2 text-left ${className}`} onClick={(e) => { setOwn(value); setAt({ x: e.clientX, y: e.clientY }); }}>
        <span className="min-w-0 truncate">{icon && named ? named.label : text}</span><Icon name={icon ? "calendar" : "down"} size={icon ? 18 : 16} />
      </button>
      {at && (
        <Dialog title={label} at={at} onClose={() => setAt(null)}>
          <ul className="-mx-5 border-b border-rule pb-2">
            {options.map((o) => (
              <li key={o.value}>
                <button type="button" aria-current={o.value === value.preset ? "true" : undefined} onClick={() => pick({ preset: o.value })} className={`flex min-h-11 w-full items-center px-5 text-left text-sm pointer-fine:min-h-9 ${o.value === value.preset ? "bg-accent-soft text-accent" : "hover:bg-surface-2"}`}>{o.label}</button>
              </li>
            ))}
          </ul>
          <div className="mt-3 grid grid-cols-2 gap-3">{day("from")}{day("to")}</div>
          <button type="button" className={`${outline} mt-3 w-full`} onClick={() => pick({ preset: "custom", from: own.from, to: own.to })}>{t("reports.apply")}</button>
        </Dialog>
      )}
    </>
  );
}
