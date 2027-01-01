"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { OFF_REASONS } from "@/lib/clinic/enums";
import type { Recurrence } from "@/lib/clinic/scheduling";
import { clearShiftDayAction, shiftDayAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, HoursFields, Radios, RepeatFields, usualRepeat, type Hours } from "../../../_ui/fields";
import { Dialog, Refusal } from "../../../_ui/parts";
import { neutral, plain, primary } from "../../../_ui/styles";

export const USUAL_SHIFT: Hours = { start: 540, end: 1020, breakStart: null, breakEnd: null };

/** One day of one person: other hours than usual, or none. `differs` offers the usual ones back. */
export function ShiftDialog({ userId, name, day: first, today, hours: now = null, differs = false, places = [], usual = "", at, onClose }: {
  userId: string; name: string; day: string; today: string; hours?: Hours | null; /** More than one clinic to be at, or nothing; and the one it starts from. */ places?: Array<{ id: string; name: string }>; usual?: string; differs?: boolean; at?: { x: number; y: number }; onClose: () => void;
}) {
  const t = useTranslations();
  const [day, setDay] = useState(first);
  const [off, setOff] = useState(now == null);
  const [hours, setHours] = useState(now ?? USUAL_SHIFT);
  const [place, setPlace] = useState(usual);
  const [reason, setReason] = useState<string>(OFF_REASONS[0]);
  const [other, setOther] = useState("");
  const [repeat, setRepeat] = useState<Recurrence | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (act: () => Promise<{ ok: true } | Failure>) => start(async () => { const r = await act(); if (r.ok) onClose(); else setFailure(r); });
  return (
    <Dialog
      title={name} onClose={onClose} at={repeat ? null : at}
      footer={
        <>
          {differs && <button type="button" className={`${plain} mr-auto`} disabled={busy} onClick={() => run(() => clearShiftDayAction(userId, day))}>{t("clinic.employee.usualHours")}</button>}
          <button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className={primary} disabled={busy} onClick={() => run(() => shiftDayAction({ userId, day, hours: off ? null : hours, branchId: !off && places.length > 1 ? place : null, reason: off && reason !== "other" ? reason : other, recurrence: repeat }))}>{t("common.save")}</button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Refusal failure={failure} />
        <Field label={t("common.date")}><input type="date" min={today} value={day} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} className={inputClass} /></Field>
        <Radios inline label={t("clinic.employee.exceptions")} value={off ? "off" : "on"} options={[{ value: "on", label: t("clinic.employee.working") }, { value: "off", label: t("clinic.employee.dayOff") }]} onChange={(v) => setOff(v === "off")} />
        {off ? (
          <Field label={t("common.reason")}>
            <select value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass}>{OFF_REASONS.map((r) => <option key={r} value={r}>{t(`clinic.off.${r}`)}</option>)}</select>
          </Field>
        ) : (
          <>
            <HoursFields label={t("clinic.employee.otherHours")} value={hours} onChange={setHours} />
            {places.length > 1 && <Field label={t("clinic.branch.one")}><select value={place} onChange={(e) => setPlace(e.target.value)} className={inputClass}>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
          </>
        )}
        {(!off || reason === "other") && <Field label={off ? t("clinic.employee.otherReason") : t("common.notes")}><input value={other} maxLength={200} onChange={(e) => setOther(e.target.value)} className={inputClass} /></Field>}
        <Check checked={repeat != null} onChange={(on) => setRepeat(on ? usualRepeat(day) : null)}>{t("clinic.book.repeats")}</Check>
        {repeat && <RepeatFields day={day} value={repeat} onChange={setRepeat} />}
      </div>
    </Dialog>
  );
}
