"use client";

import { useEffect, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { addDay, formatClock, isoWeekday } from "@/lib/attendance/schedule";
import type { Failure, Result } from "@/app/(clinic)/clinic/result";
import { Icon } from "@/app/(clinic)/_ui/icons";
import { Refusal } from "@/app/(clinic)/_ui/parts";
import { inputBase } from "@/app/(clinic)/_ui/form";
import { iconButton, outline } from "./look";
import { longDay, monthName, weekdayName } from "@/app/(clinic)/_ui/time";

export type Day = { day: string; slots: Array<{ minute: number; employees: string[] }> };
export type Slot = { day: string; minute: number; employees: string[] };

/** A week of days and the free times of one of them. Where the times come from is the caller's: a new visit, or one being moved. */
export function TimePicker({ firstDay, lastDay, load, next, value, who, onPick, staff }: {
  firstDay: string; lastDay: string; who: string;
  /** Must keep its identity while what is being booked stays the same. */
  load: (firstDay: string) => Promise<Result<Day[]>>; next?: (from: string) => Promise<Result<string | null>>;
  value: Pick<Slot, "day" | "minute"> | null; onPick: (slot: Slot | null) => void;
  /** Whom the client may ask for instead. */
  staff?: { options: ReadonlyArray<{ id: string; name: string }>; value: string; onChange: (id: string) => void };
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [from, setFrom] = useState(value && value.day > addDay(firstDay, 6) ? value.day : firstDay);
  const [day, setDay] = useState<string | null>(value?.day ?? null);
  const [week, setWeek] = useState<{ from: string; load: typeof load; days: Day[] } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [none, setNone] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [seeking, seek] = useTransition();
  useEffect(() => {
    let live = true;
    void load(from).then((result) => {
      if (!live) return;
      if (!result.ok) { setFailure(result); setWeek({ from, load, days: [] }); return; }
      setFailure(null);
      setWeek({ from, load, days: result.data });
      // Straight to the first day with something free.
      setDay((now) => (now && result.data.some((d) => d.day === now && d.slots.length) ? now : (result.data.find((d) => d.slots.length)?.day ?? null)));
    });
    return () => { live = false; };
  }, [from, load]);
  const loading = week?.from !== from || week.load !== load;
  const slots = loading ? [] : (week.days.find((d) => d.day === day)?.slots ?? []);
  const parts = [
    ["morning", slots.filter((s) => s.minute < 720)], ["afternoon", slots.filter((s) => s.minute >= 720 && s.minute < 1020)], ["evening", slots.filter((s) => s.minute >= 1020)],
  ] as const;
  return (
    <div className="flex flex-col gap-5 pb-6">
      <div className="flex min-h-16 items-center justify-between gap-3 rounded-lg border border-rule bg-surface-2 px-4 py-2">
        {choosing && staff ? (
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted">{t("clinic.public.employee")}
            <select autoFocus value={staff.value} onChange={(e) => { staff.onChange(e.target.value); setChoosing(false); setNone(false); }} className={`w-full text-foreground ${inputBase}`}>
              <option value="">{t("clinic.public.firstAvailable")}</option>{staff.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
        ) : (
          <>
            <p className="min-w-0"><span className="block text-xs text-muted">{t("clinic.public.employee")}</span><span className="font-medium">{who}</span></p>
            {staff && <button type="button" className="min-h-11 rounded-lg bg-surface px-5 text-sm text-muted hover:text-foreground" onClick={() => setChoosing(true)}>{t("common.edit")}</button>}
          </>
        )}
      </div>
      <div>
        <div className="mb-3 flex items-center gap-2.5">
          <p className="text-lg font-semibold">{monthName(day ?? from, locale)}</p>
          {/* The day itself is chosen in the phone's own calendar; the button only opens it. */}
          <span className="relative inline-flex h-11 w-11 items-center justify-center rounded-lg bg-accent-soft focus-within:outline-2 focus-within:outline-accent">
            <Icon name="calendar" size={20} />
            <input
              type="date" min={firstDay} max={lastDay} value={day ?? from} aria-label={t("common.date")} onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* An older browser opens it by itself. */ } }}
              onChange={(e) => { const v = e.target.value; if (v >= firstDay && v <= lastDay) { setFrom(v); setDay(v); onPick(null); } }} className="absolute inset-0 h-full w-full cursor-pointer text-base opacity-0"
            />
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className={`${iconButton} -ml-2 w-7! sm:w-9!`} aria-label={t("clinic.public.earlier")} disabled={from <= firstDay} onClick={() => { setFrom(addDay(from, -7) < firstDay ? firstDay : addDay(from, -7)); onPick(null); }}><Icon name="left" /></button>
          <div className="grid flex-1 grid-cols-7 gap-1 sm:gap-2.5">
            {Array.from({ length: 7 }, (_, i) => addDay(from, i)).map((d) => {
              const free = !loading && (week.days.find((x) => x.day === d)?.slots.length ?? 0) > 0;
              const on = d === day && free;
              return (
                <button key={d} type="button" disabled={!free} aria-pressed={on} aria-label={longDay(d, locale)} onClick={() => { setDay(d); onPick(null); }} className={`flex h-16 flex-col items-center justify-center gap-0.5 rounded-lg text-sm sm:h-20 ${on ? "bg-(--button) text-(--button-ink)" : free ? "bg-accent-soft" : "text-muted opacity-60"}`}>
                  <span className="text-[0.6875rem] uppercase sm:text-xs">{weekdayName(isoWeekday(d), locale)}</span><span className="tabular text-lg sm:text-xl">{Number(d.slice(8))}</span>
                </button>
              );
            })}
          </div>
          <button type="button" className={`${iconButton} -mr-2 w-7! sm:w-9!`} aria-label={t("clinic.public.later")} disabled={addDay(from, 7) > lastDay} onClick={() => { setFrom(addDay(from, 7)); onPick(null); }}><Icon name="right" /></button>
        </div>
      </div>
      <Refusal failure={failure} />
      <div aria-live="polite" className="min-h-40">
        {loading && <p className="py-8 text-center text-muted">{t("common.loading")}</p>}
        {!loading && !failure && slots.length === 0 && (
          <div className="py-8 text-center text-muted">
            <p>{t(none ? "clinic.public.nothingFree" : "clinic.public.noTimes")}</p>
            {next && !none && (
              <button
                type="button" className={`${outline} mt-3`} disabled={seeking}
                onClick={() => seek(async () => {
                  const found = await next(addDay(from, 7));
                  if (!found.ok) return setFailure(found);
                  if (!found.data) return setNone(true);
                  setFrom(found.data); setDay(found.data);
                })}
              >
                {t(seeking ? "common.loading" : "clinic.public.nextFree")}
              </button>
            )}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2 sm:gap-4">
          {slots.length > 0 && parts.map(([name, list]) => (
            <div key={name}>
              <h2 className="mb-3 text-center text-sm font-semibold">{t(`clinic.public.${name}`)}</h2>
              <ul className="flex flex-col gap-2">
                {list.map((s) => {
                  const on = value?.day === day && value?.minute === s.minute;
                  return <li key={s.minute}><button type="button" aria-pressed={on} onClick={() => onPick({ day: day!, ...s })} className={`tabular min-h-11 w-full rounded-lg border text-sm ${on ? "border-accent bg-(--button) text-(--button-ink)" : "border-rule bg-surface hover:border-accent"}`}>{formatClock(s.minute)}</button></li>;
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
