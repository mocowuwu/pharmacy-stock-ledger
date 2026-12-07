"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { inputBase } from "@/components/ui";

export type WeekDay = { weekday: number; mode: "work" | "off" | "inherit"; start: string; end: string };

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** True when every working day starts and ends at the same time. */
function shareHours(days: WeekDay[]): boolean {
  const work = days.filter((d) => d.mode === "work");
  return work.every((d) => d.start === work[0].start && d.end === work[0].end);
}

/**
 * A working week.
 *
 * Most clinics keep the same hours every day they open, so that is the first
 * thing shown: which days, and one start and end. A clinic whose Saturday is
 * shorter opens the per-day list. A person mostly follows their clinic; only
 * someone on different days gets a week of their own.
 *
 * Whatever the view, the form posts the same fields as always --
 * `mode1`..`mode7`, `start1`.., `end1`.. -- so the server reads one shape. An
 * end at or before the start runs past midnight.
 */
export function WeekEditor({
  initial,
  allowInherit,
  clinicWeek,
}: {
  initial: WeekDay[];
  allowInherit: boolean;
  /** For a person: what "as the clinic" means on each day. */
  clinicWeek?: Record<number, string>;
}) {
  const t = useTranslations("attendance.week");
  const [days, setDays] = useState(initial);
  const [perDay, setPerDay] = useState(() => !shareHours(initial));
  const [own, setOwn] = useState(() => initial.some((d) => d.mode !== "inherit"));
  const set = (weekday: number, patch: Partial<WeekDay>) =>
    setDays((all) => all.map((d) => (d.weekday === weekday ? { ...d, ...patch } : d)));
  const setAll = (patch: Partial<WeekDay>) => setDays((all) => all.map((d) => ({ ...d, ...patch })));

  const firstWork = days.find((d) => d.mode === "work") ?? days[0];
  const posted = allowInherit && !own ? days.map((d) => ({ ...d, mode: "inherit" as const })) : days;

  const hidden = (
    <>
      {posted.map((d) => (
        <span key={d.weekday} hidden>
          <input type="hidden" name={`mode${d.weekday}`} value={d.mode} />
          <input type="hidden" name={`start${d.weekday}`} value={d.start} />
          <input type="hidden" name={`end${d.weekday}`} value={d.end} />
        </span>
      ))}
    </>
  );

  const times = (start: string, end: string, onChange: (patch: { start?: string; end?: string }) => void, label: string) => (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="time"
        value={start}
        onChange={(e) => onChange({ start: e.target.value })}
        className={`${inputBase} w-32`}
        aria-label={`${label} ${t("start")}`}
      />
      <span className="text-faint" aria-hidden>
        –
      </span>
      <input
        type="time"
        value={end}
        onChange={(e) => onChange({ end: e.target.value })}
        className={`${inputBase} w-32`}
        aria-label={`${label} ${t("end")}`}
      />
      {end && start && end <= start && <span className="text-xs text-faint">{t("overnight")}</span>}
    </div>
  );

  const choice = (selected: boolean) =>
    `inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3.5 text-sm font-medium transition-colors ${
      selected ? "border-accent bg-accent-soft text-accent" : "border-rule text-muted hover:text-accent"
    }`;

  /* ---------------------------------------------------------- a person */
  if (allowInherit) {
    return (
      <div className="flex flex-col gap-4">
        {hidden}
        <div role="radiogroup" className="grid gap-2 sm:grid-cols-2">
          {[false, true].map((value) => (
            <label
              key={String(value)}
              className={`flex cursor-pointer flex-col gap-1 rounded-xl border p-4 transition-colors ${
                own === value ? "border-accent bg-accent-soft/60" : "border-rule hover:border-accent/50"
              }`}
            >
              <span className="flex items-center gap-2.5 font-medium">
                <input type="radio" className="h-4 w-4 accent-[var(--accent)]" checked={own === value} onChange={() => setOwn(value)} />
                {value ? t("own") : t("follow")}
              </span>
              <span className="pl-6.5 text-sm text-muted">{value ? t("ownHelp") : t("followHelp")}</span>
            </label>
          ))}
        </div>
        {!own ? (
          <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-xl bg-surface-2/60 px-4 py-3 text-sm sm:grid-cols-4">
            {DAYS.map((d) => (
              <li key={d} className="flex justify-between gap-2">
                <span className="text-muted">{t(`short${d}` as "short1")}</span>
                <span className="tabular">{clinicWeek?.[d] ?? "—"}</span>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="flex flex-col divide-y divide-rule rounded-xl border border-rule">
            {days.map((day) => (
              <li key={day.weekday} className="flex flex-col gap-2 px-3.5 py-3 @container">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span className="w-24 shrink-0 text-sm font-medium">{t(`day${day.weekday}` as "day1")}</span>
                  <div role="radiogroup" aria-label={t(`day${day.weekday}` as "day1")} className="flex flex-wrap gap-1.5">
                    {(["inherit", "work", "off"] as const).map((mode) => (
                      <label key={mode} className={choice(day.mode === mode)}>
                        <input
                          type="radio"
                          className="sr-only"
                          checked={day.mode === mode}
                          onChange={() => set(day.weekday, { mode })}
                        />
                        {t(mode)}
                      </label>
                    ))}
                  </div>
                  {day.mode === "inherit" && (
                    <span className="text-sm text-faint tabular">{clinicWeek?.[day.weekday] ?? ""}</span>
                  )}
                </div>
                {day.mode === "work" &&
                  times(day.start, day.end, (patch) => set(day.weekday, patch), t(`day${day.weekday}` as "day1"))}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  /* ---------------------------------------------------------- a clinic */
  const workCount = days.filter((d) => d.mode === "work").length;
  return (
    <div className="flex flex-col gap-5">
      {hidden}
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">{t("workingDays")}</span>
        <div className="flex flex-wrap gap-1.5">
          {days.map((day) => (
            <label key={day.weekday} className={`${choice(day.mode === "work")} min-w-14 justify-center`}>
              <input
                type="checkbox"
                className="sr-only"
                checked={day.mode === "work"}
                onChange={(e) =>
                  set(day.weekday, {
                    mode: e.target.checked ? "work" : "off",
                    // A day switched on joins with the hours the others keep.
                    ...(e.target.checked && !perDay ? { start: firstWork.start, end: firstWork.end } : {}),
                  })
                }
              />
              {t(`short${day.weekday}` as "short1")}
            </label>
          ))}
        </div>
        {workCount === 0 && <p className="text-sm text-warning-ink">{t("noWorkDays")}</p>}
      </div>

      {!perDay ? (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">{t("hours")}</span>
          {times(firstWork.start, firstWork.end, (patch) => setAll(patch), t("hours"))}
          <button
            type="button"
            onClick={() => setPerDay(true)}
            className="mt-1 w-fit text-sm font-medium text-accent underline-offset-2 hover:underline"
          >
            {t("perDay")}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <ul className="flex flex-col divide-y divide-rule rounded-xl border border-rule">
            {days
              .filter((d) => d.mode === "work")
              .map((day) => (
                <li key={day.weekday} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-2.5">
                  <span className="w-24 shrink-0 text-sm font-medium">{t(`day${day.weekday}` as "day1")}</span>
                  {times(day.start, day.end, (patch) => set(day.weekday, patch), t(`day${day.weekday}` as "day1"))}
                </li>
              ))}
          </ul>
          <button
            type="button"
            onClick={() => {
              setAll({ start: firstWork.start, end: firstWork.end });
              setPerDay(false);
            }}
            className="w-fit text-sm font-medium text-accent underline-offset-2 hover:underline"
          >
            {t("sameHours")}
          </button>
        </div>
      )}
    </div>
  );
}
