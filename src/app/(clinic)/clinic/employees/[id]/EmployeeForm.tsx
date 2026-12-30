"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/components/ui";
import { formatClock } from "@/lib/attendance/schedule";
import type { WeekInput } from "@/lib/clinic/catalogue";
import { clearShiftDayAction, saveEmployeeAction, shiftDayAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, TimeSelect } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { iconButton, outline, Panel, pill, plain, Refusal } from "../../../_ui/parts";
import { shortDay, weekdayName } from "../../../_ui/time";

type Initial = { userId: string; displayName: string; title: string; bio: string; onlineBookable: boolean; active: boolean; week: WeekInput };

export function EmployeeForm({ initial }: { initial: Initial }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const day = (weekday: number, change: Partial<WeekInput[number]> | null) =>
    setForm({ ...form, week: change == null ? form.week.filter((d) => d.weekday !== weekday) : form.week.map((d) => (d.weekday === weekday ? { ...d, ...change } : d)) });
  return (
    <Panel>
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <Field label={t("clinic.employee.name")} required><input value={form.displayName} maxLength={120} onChange={(e) => setForm({ ...form, displayName: e.target.value })} className={inputClass} /></Field>
        <Field label={t("clinic.employee.title")}><input value={form.title} maxLength={120} placeholder={t("clinic.employee.titleHint")} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputClass} /></Field>
        <div className="sm:col-span-2"><Field label={t("clinic.employee.bio")}><textarea rows={2} value={form.bio} maxLength={1000} onChange={(e) => setForm({ ...form, bio: e.target.value })} className={inputClass} /></Field></div>
      </div>
      <h2 className="border-t border-rule px-4 pt-3 font-semibold">{t("clinic.employee.week")}</h2>
      <ul className="divide-y divide-rule px-4">
        {[1, 2, 3, 4, 5, 6, 7].map((weekday) => {
          const shift = form.week.find((d) => d.weekday === weekday);
          const name = weekdayName(weekday, locale, "long");
          return (
            <li key={weekday} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
              <span className="w-32"><Check checked={shift != null} onChange={(on) => (on ? setForm({ ...form, week: [...form.week, { weekday, startMinute: 540, endMinute: 1020 }] }) : day(weekday, null))}>{name}</Check></span>
              {shift ? (
                <span className="flex items-center gap-2">
                  <TimeSelect value={shift.startMinute} step={30} className="w-28" label={`${name}: ${t("clinic.book.from")}`} onChange={(startMinute) => day(weekday, { startMinute })} />
                  <span aria-hidden="true">–</span>
                  <TimeSelect value={shift.endMinute} step={30} className="w-28" label={`${name}: ${t("clinic.book.to")}`} onChange={(endMinute) => day(weekday, { endMinute })} />
                </span>
              ) : <span className="text-sm text-faint">{t("clinic.employee.dayOff")}</span>}
            </li>
          );
        })}
      </ul>
      <div className="border-t border-rule px-4 py-2">
        <Check checked={form.onlineBookable} onChange={(onlineBookable) => setForm({ ...form, onlineBookable })}>{t("clinic.employee.online")}</Check>
        <Check checked={form.active} onChange={(active) => setForm({ ...form, active })}>{t("clinic.employee.active")}</Check>
      </div>
      <div className="border-t border-rule px-4 py-3">
        <Refusal failure={failure} />
        <div className={`flex justify-end gap-2 ${failure ? "mt-2" : ""}`}>
          <button type="button" className={plain} onClick={() => router.back()}>{t("common.cancel")}</button>
          <button type="button" className={pill} disabled={busy || !form.displayName.trim()} onClick={() => start(async () => { const r = await saveEmployeeAction(form); if (r.ok) router.push("/clinic/employees"); else setFailure(r); })}>{t("common.save")}</button>
        </div>
      </div>
    </Panel>
  );
}

/** Dates that differ from the usual week: leave, or other hours. */
export function ShiftDays({ userId, today, days }: { userId: string; today: string; days: Array<{ day: string; start: number | null; end: number | null; reason: string | null }> }) {
  const t = useTranslations();
  const locale = useLocale();
  const [day, setDay] = useState("");
  const [off, setOff] = useState(true);
  const [hours, setHours] = useState({ start: 540, end: 1020 });
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <Panel title={t("clinic.employee.exceptions")}>
      <div className="flex flex-col gap-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("common.date")}><input type="date" min={today} value={day} onChange={(e) => setDay(e.target.value)} className={inputClass} /></Field>
          <Field label={t("common.reason")}><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} className={inputClass} /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Check checked={off} onChange={setOff}>{t("clinic.employee.dayOff")}</Check>
          {!off && (
            <span className="flex items-center gap-2">
              <TimeSelect value={hours.start} step={30} className="w-28" label={t("clinic.book.from")} onChange={(v) => setHours({ ...hours, start: v })} /><span aria-hidden="true">–</span>
              <TimeSelect value={hours.end} step={30} className="w-28" label={t("clinic.book.to")} onChange={(v) => setHours({ ...hours, end: v })} />
            </span>
          )}
          <button
            type="button" className={`${outline} ml-auto`} disabled={busy || !day}
            onClick={() => start(async () => { const r = await shiftDayAction({ userId, day, hours: off ? null : hours, reason }); if (!r.ok) return setFailure(r); setFailure(null); setDay(""); setReason(""); })}
          >
            {t("clinic.checkout.add")}
          </button>
        </div>
        <Refusal failure={failure} />
      </div>
      <ul className="divide-y divide-rule border-t border-rule">
        {days.map((d) => (
          <li key={d.day} className="flex min-h-12 items-center justify-between gap-2 px-4 text-sm">
            <span><span className="font-medium">{shortDay(d.day, locale)}</span> · <span className="tabular">{d.start == null || d.end == null ? t("clinic.employee.dayOff") : `${formatClock(d.start)}–${formatClock(d.end)}`}</span>{d.reason ? <span className="text-muted"> · {d.reason}</span> : null}</span>
            <button type="button" className={iconButton} disabled={busy} aria-label={t("clinic.employee.clearDay", { day: shortDay(d.day, locale) })} onClick={() => start(async () => { const r = await clearShiftDayAction(userId, d.day); setFailure(r.ok ? null : r); })}><Icon name="trash" size={18} /></button>
          </li>
        ))}
        {days.length === 0 && <li className="p-5 text-center text-sm text-muted">{t("clinic.employee.noExceptions")}</li>}
      </ul>
    </Panel>
  );
}
