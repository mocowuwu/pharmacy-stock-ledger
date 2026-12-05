"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { inputBase } from "@/components/ui";

export type WeekDay = { weekday: number; mode: "work" | "off" | "inherit"; start: string; end: string };

/**
 * A working week, one row per weekday. A clinic's day is a shift or a day off;
 * a person's day can also follow the clinic, which is what most days of most
 * people do. An end time at or before the start runs past midnight.
 */
export function WeekEditor({
  initial,
  allowInherit,
  clinicWeek,
}: {
  initial: WeekDay[];
  allowInherit: boolean;
  /** For a person: what "follow the clinic" means on each day, to show beside it. */
  clinicWeek?: Record<number, string>;
}) {
  const t = useTranslations("attendance.week");
  const [days, setDays] = useState(initial);
  const set = (weekday: number, patch: Partial<WeekDay>) =>
    setDays((all) => all.map((d) => (d.weekday === weekday ? { ...d, ...patch } : d)));
  const modes = allowInherit ? (["inherit", "work", "off"] as const) : (["work", "off"] as const);

  return (
    <div className="@container">
      <ul className="flex flex-col divide-y divide-rule rounded-xl border border-rule">
        {days.map((day) => (
          <li key={day.weekday} className="flex flex-col gap-2 px-3 py-3 @lg:flex-row @lg:items-center">
            <span className="w-28 shrink-0 text-sm font-medium">{t(`day${day.weekday}` as "day1")}</span>
            <div role="radiogroup" aria-label={t(`day${day.weekday}` as "day1")} className="flex gap-1">
              {modes.map((mode) => (
                <label
                  key={mode}
                  className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3 text-sm ${
                    day.mode === mode ? "border-accent bg-accent-soft text-accent" : "border-rule text-muted"
                  }`}
                >
                  <input
                    type="radio"
                    className="sr-only"
                    name={`mode${day.weekday}`}
                    value={mode}
                    checked={day.mode === mode}
                    onChange={() => set(day.weekday, { mode })}
                  />
                  {t(mode)}
                </label>
              ))}
            </div>
            {day.mode === "work" ? (
              <div className="flex items-center gap-2">
                <input
                  type="time"
                  name={`start${day.weekday}`}
                  value={day.start}
                  onChange={(e) => set(day.weekday, { start: e.target.value })}
                  className={`${inputBase} w-32`}
                  aria-label={t("start")}
                  required
                />
                <span className="text-faint">–</span>
                <input
                  type="time"
                  name={`end${day.weekday}`}
                  value={day.end}
                  onChange={(e) => set(day.weekday, { end: e.target.value })}
                  className={`${inputBase} w-32`}
                  aria-label={t("end")}
                  required
                />
                {day.end && day.start && day.end <= day.start && (
                  <span className="text-xs text-faint">{t("overnight")}</span>
                )}
              </div>
            ) : (
              <span className="text-sm text-faint">
                {day.mode === "inherit" ? (clinicWeek?.[day.weekday] ?? "") : t("offHint")}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
