"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { inputBase, inputClass } from "@/components/ui";
import { formatClock } from "@/lib/attendance/schedule";
import { formatMoney, parseMoney } from "@/lib/format/money";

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
    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
      <input
        type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
        className="h-5 w-5 shrink-0 accent-[var(--accent)]"
      />
      <span>{children}</span>
    </label>
  );
}

/** A reason in the person's own words, for anything that ends or undoes something. */
export function ReasonField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslations();
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {t("common.reason")}
      <input value={value} onChange={(e) => onChange(e.target.value)} maxLength={300} className={`${inputClass} font-normal`} />
    </label>
  );
}
