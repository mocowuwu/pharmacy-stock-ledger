"use client";

import { useId, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { addDay, formatClock, isoWeekday } from "@/lib/attendance/schedule";
import type { WeekHours } from "@/lib/clinic/enums";
import type { Recurrence } from "@/lib/clinic/scheduling";
import { formatMoney, parseMoney } from "@/lib/format/money";
import { Icon, type IconName } from "./icons";
import { longDay, weekdayName } from "./time";

/**
 * A rupiah field. It keeps what was typed until it is left, then shows the
 * amount grouped; what it cannot read comes back as null rather than a guess.
 */
export function MoneyInput({ value, onChange, disabled, label, className = "" }: {
  value: number | null;
  onChange: (value: number | null) => void;
  disabled?: boolean;
  label: string;
  className?: string;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? (value == null ? "" : formatMoney(value, { bare: true }));
  const bad = typed != null && typed.trim() !== "" && parseMoney(typed) == null;
  return (
    <input
      type="text" inputMode="numeric" value={shown} disabled={disabled} aria-label={label} aria-invalid={bad || undefined}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setTyped(e.target.value);
        onChange(e.target.value.trim() === "" ? null : parseMoney(e.target.value));
      }}
      onBlur={() => { if (!bad) setTyped(null); }}
      className={`${inputBase} tabular min-w-0 text-right ${bad ? "border-critical" : ""} ${className || "w-full"}`}
    />
  );
}

/** Times on the clinic's own grid, plus the current one if it sits off it. */
export function TimeSelect({ value, onChange, step = 15, label, from = 0, to = 1440, className = "" }: {
  value: number; onChange: (minute: number) => void; step?: number; label: string; from?: number; to?: number; className?: string;
}) {
  const options = new Set([value]);
  for (let m = from; m <= to; m += step) options.add(m);
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} className={`tabular ${className || "w-full"} ${inputBase}`}>
      {[...options].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{formatClock(m)}</option>)}
    </select>
  );
}

export function MinutesInput({ value, onChange, label, max = 720, className = "" }: {
  value: number; onChange: (minutes: number) => void; label: string; max?: number; className?: string;
}) {
  return (
    <input
      type="number" inputMode="numeric" min={0} max={max} step={5} value={value} aria-label={label}
      onChange={(e) => onChange(Math.max(0, Math.min(max, Math.trunc(Number(e.target.value) || 0))))}
      className={`tabular ${className || "w-full"} ${inputBase}`}
    />
  );
}

/** A tick with its whole row as the target. */
export function Check({ checked, onChange, children, disabled }: {
  checked: boolean; onChange: (checked: boolean) => void; children: ReactNode; disabled?: boolean;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm pointer-fine:min-h-9">
      <input
        type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
        className="h-5 w-5 shrink-0 accent-[var(--accent)] pointer-fine:h-[1.125rem] pointer-fine:w-[1.125rem]"
      />
      <span>{children}</span>
    </label>
  );
}

/** A reason in the person's own words, for anything that ends or undoes something. */
export function ReasonField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslations();
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {t("common.reason")}
      <input value={value} onChange={(e) => onChange(e.target.value)} maxLength={300} className={`text-foreground ${inputClass}`} />
    </label>
  );
}

/** A colour, or none: none falls back to whatever is behind it in the order. */
export function ColorField({ label, value, onChange }: { label: string; value: string | null; onChange: (color: string | null) => void }) {
  const t = useTranslations();
  return (
    <fieldset className="flex flex-col gap-1.5 text-sm">
      <legend className="mb-1 text-xs text-muted">{label}</legend>
      <span className="flex items-center gap-2">
        <input type="color" value={value ?? "#8a94a3"} aria-label={label} onChange={(e) => onChange(e.target.value)} className={`h-11 w-16 cursor-pointer rounded border border-field bg-surface p-1 ${value ? "" : "opacity-40"}`} />
        {value ? <button type="button" className="min-h-11 px-2 text-accent hover:underline" onClick={() => onChange(null)}>{t("clinic.noColor")}</button> : <span className="text-muted">{t("clinic.noColorSet")}</span>}
      </span>
    </fieldset>
  );
}

export type Hours = { start: number; end: number; breakStart: number | null; breakEnd: number | null };

/** Working hours with an optional break, which is also how a split shift is written. */
export function HoursFields({ value, onChange, label }: { value: Hours; onChange: (hours: Hours) => void; label: string }) {
  const t = useTranslations();
  const time = (key: "start" | "end" | "breakStart" | "breakEnd", name: string) => (
    <TimeSelect value={value[key] ?? 720} step={15} className="w-28" label={`${label}: ${name}`} onChange={(minute) => onChange({ ...value, [key]: minute })} />
  );
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
      <span className="flex items-center gap-2">{time("start", t("clinic.book.from"))}<span aria-hidden="true">–</span>{time("end", t("clinic.book.to"))}</span>
      {value.breakStart == null ? (
        <button type="button" className="min-h-11 text-sm font-medium text-accent hover:underline" onClick={() => onChange({ ...value, breakStart: 720, breakEnd: 780 })}>+ {t("clinic.employee.break")}</button>
      ) : (
        <span className="flex items-center gap-2 text-sm">
          <span className="text-muted">{t("clinic.employee.break")}</span>
          {time("breakStart", t("clinic.employee.breakFrom"))}<span aria-hidden="true">–</span>{time("breakEnd", t("clinic.employee.breakTo"))}
          <button type="button" className="min-h-11 px-2 text-accent hover:underline" onClick={() => onChange({ ...value, breakStart: null, breakEnd: null })}>{t("clinic.employee.noBreak")}</button>
        </span>
      )}
    </span>
  );
}

/** Opening hours for each weekday; an unticked day is closed. */
export function WeekHoursField({ value, onChange }: { value: WeekHours; onChange: (hours: WeekHours) => void }) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <ul className="divide-y divide-rule rounded-sm border border-line px-3">
      {[1, 2, 3, 4, 5, 6, 7].map((day) => {
        const on = value[String(day)];
        const name = weekdayName(day, locale);
        const set = (hours: { start: number; end: number } | undefined) => {
          const next = { ...value };
          if (hours) next[String(day)] = hours;
          else delete next[String(day)];
          onChange(next);
        };
        return (
          <li key={day} className="flex flex-wrap items-center justify-between gap-x-3">
            <Check checked={on != null} onChange={(open) => set(open ? { start: 540, end: 1020 } : undefined)}>{name}</Check>
            {on ? (
              <span className="flex items-center gap-2 py-1">
                <TimeSelect value={on.start} step={30} to={1410} className="w-28" label={`${name}: ${t("clinic.book.from")}`} onChange={(start) => set({ start, end: Math.max(on.end, start + 30) })} /><span aria-hidden="true">–</span>
                <TimeSelect value={on.end} step={30} from={on.start + 30} className="w-28" label={`${name}: ${t("clinic.book.to")}`} onChange={(end) => set({ ...on, end })} />
              </span>
            ) : <span className="text-sm text-muted">{t("clinic.employee.closed")}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** A whole number, kept between its ends while it is typed. */
export function CountInput({ value, onChange, label, min = 0, max = 999, className = "w-full", disabled }: {
  value: number; onChange: (value: number) => void; label: string; min?: number; max?: number; className?: string; disabled?: boolean;
}) {
  return (
    <input
      type="number" inputMode="numeric" min={min} max={max} value={value} disabled={disabled} aria-label={label} className={`tabular ${className} ${inputBase}`}
      onChange={(e) => onChange(Math.max(min, Math.min(max, Math.trunc(Number(e.target.value) || min))))}
    />
  );
}

/** One of a few, each with what it means under it. `inline` for two words side by side. */
export function Radios<T extends string>({ label, value, options, onChange, inline = false }: {
  label: string; value: T; options: ReadonlyArray<{ value: T; label: ReactNode; hint?: ReactNode }>; onChange: (value: T) => void; inline?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className={inline ? "flex flex-wrap gap-x-5" : "flex flex-col"}>
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label key={o.value} className="flex min-h-11 cursor-pointer items-start gap-2.5 py-2.5 text-sm pointer-fine:min-h-9 pointer-fine:py-2">
          <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} className="h-5 w-5 shrink-0 accent-[var(--accent)] pointer-fine:h-[1.125rem] pointer-fine:w-[1.125rem]" />
          <span>{o.label}{o.hint && <span className="mt-0.5 block text-muted">{o.hint}</span>}</span>
        </label>
      ))}
    </fieldset>
  );
}

const track = (green: boolean) => `relative h-3.5 w-8 shrink-0 rounded-full bg-[#b5b5b5] transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 peer-disabled:opacity-50 before:absolute before:-top-[3px] before:-left-0.5 before:h-5 before:w-5 before:rounded-full before:bg-white before:shadow-[0_1px_3px_rgba(0,0,0,0.45)] before:transition-transform peer-checked:before:translate-x-4 ${
  green ? "peer-checked:bg-[#7fc48a] peer-checked:before:bg-[#1f8a35]" : "peer-checked:bg-accent/50 peer-checked:before:bg-accent"
}`;

/** A question answered by a switch, with the answer written after it. */
export function YesNo({ on, onChange, children, green = false, disabled }: {
  on: boolean; onChange: (on: boolean) => void; children: ReactNode; green?: boolean; disabled?: boolean;
}) {
  const t = useTranslations();
  return (
    <label className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 text-sm pointer-fine:min-h-9">
      <span className="font-medium">{children}</span>
      <span className="flex items-center gap-2.5">
        <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
        <span aria-hidden="true" className={track(green)} />
        <span aria-hidden="true" className="text-muted">{t(on ? "common.yes" : "common.no")}</span>
      </span>
    </label>
  );
}

/** On or off, for a setting that takes effect as a whole. Green where it opens something to clients. */
export function Switch({ on, onChange, children, green = false, disabled }: {
  on: boolean; onChange: (on: boolean) => void; children?: ReactNode; green?: boolean; disabled?: boolean;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm pointer-fine:min-h-9">
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span aria-hidden="true" className={track(green)} />
      {children && <span className="min-w-0">{children}</span>}
    </label>
  );
}

/** A question over a field, the way the booking form asks. */
export function Ask({ icon, children, required }: { icon: IconName; children: ReactNode; required?: boolean }) {
  return <span className="flex items-center gap-1.5 text-[0.9375rem] text-foreground"><Icon name={icon} size={18} /> {children}{required && <span className="text-critical">*</span>}</span>;
}

/** A date written out, which opens a calendar when it is pressed. */
export function DayPick({ value, onChange, label, className = "text-lg" }: { value: string; onChange: (day: string) => void; label: string; className?: string }) {
  const locale = useLocale();
  return (
    <span className={`relative inline-flex min-h-11 items-center gap-1.5 rounded pointer-fine:min-h-9 has-focus-visible:ring-2 has-focus-visible:ring-accent ${className}`}>
      {longDay(value, locale)} <Icon name="down" size={16} />
      <input
        type="date" value={value} aria-label={label} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* the browser opens its own */ } }}
        onChange={(e) => { if (e.target.value) onChange(e.target.value); }}
      />
    </span>
  );
}

/** Weekly on the same day for a month: what "repeat" starts from. */
export const usualRepeat = (day: string): Recurrence => ({ frequency: "weekly", interval: 1, weekdays: [isoWeekday(day)], until: addDay(day, 28) });

/** Every N weeks or months, on these days, until a date. */
export function RepeatFields({ value, onChange, day }: { value: Recurrence; onChange: (v: Recurrence) => void; day: string }) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <fieldset className="rounded-sm border border-line px-3 pt-1 pb-3">
      <legend className="sr-only">{t("clinic.book.repeats")}</legend>
      <p className="py-1.5 text-sm">{t("clinic.book.repeatFrom", { day: longDay(day, locale) })}</p>
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <div>
          <span className="mb-1 block text-xs text-muted">{t("clinic.book.repeatEvery")}</span>
          <span className="flex gap-2">
            <input
              type="number" min={1} max={52} value={value.interval} aria-label={t("clinic.book.repeatEvery")}
              onChange={(e) => onChange({ ...value, interval: Math.max(1, Math.min(52, Math.trunc(Number(e.target.value) || 1))) })}
              className={`tabular w-16 ${inputBase}`}
            />
            <select
              value={value.frequency} aria-label={t("clinic.book.repeats")} className={inputBase}
              onChange={(e) => onChange({ ...value, frequency: e.target.value === "monthly" ? "monthly" : "weekly" })}
            >
              <option value="weekly">{t("clinic.book.week")}</option>
              <option value="monthly">{t("clinic.book.month")}</option>
            </select>
          </span>
        </div>
        {value.frequency === "weekly" && (
          <div>
            <span className="mb-1 block text-xs text-muted">{t("clinic.book.repeatOn")}</span>
            <div className="flex gap-1.5">
              {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                const on = value.weekdays.includes(d);
                return (
                  <button
                    key={d} type="button" aria-pressed={on} aria-label={weekdayName(d, locale, "long")} title={weekdayName(d, locale, "long")}
                    onClick={() => onChange({ ...value, weekdays: on ? value.weekdays.filter((x) => x !== d) : [...value.weekdays, d].sort() })}
                    className={`h-10 w-10 rounded-full border text-sm pointer-fine:h-8 pointer-fine:w-8 ${on ? "border-accent bg-accent text-accent-contrast" : "border-field hover:bg-accent-soft"}`}
                  >
                    {weekdayName(d, locale, "narrow")}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs text-muted">
          {t("clinic.book.repeatEnd")}
          <input type="date" min={day} value={value.until} onChange={(e) => onChange({ ...value, until: e.target.value })} className={`text-foreground ${inputClass}`} />
        </label>
      </div>
    </fieldset>
  );
}
