"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { addDay } from "@/lib/attendance/schedule";
import type { ClientVisit } from "@/lib/clinic/portal";
import type { VisitAccess } from "@/lib/dal/clinic/portal";
import { formatMoney } from "@/lib/format/money";
import type { Failure, Result } from "@/app/(clinic)/clinic/result";
import { Icon } from "@/app/(clinic)/_ui/icons";
import { Refusal } from "@/app/(clinic)/_ui/parts";
import { InfoCard, PlaceCard, WhenCard } from "./cards";
import { bar, danger, outline, plain, primary } from "./look";
import { callOffAction, comingAction, moveToAction, moveWeekAction, openFormAction } from "../actions";
import { TimePicker, type Slot } from "./TimePicker";

/** One visit, and what its client may still do about it. */
export function VisitCard({ visit, by, today, brand, place: usual, phone: line, payWords }: { visit: ClientVisit; by: VisitAccess; today: string; brand: string; place: string | null; phone: string | null; payWords: string | null }) {
  const t = useTranslations();
  // The visit's own clinic, once there is more than one to come to.
  const { clinic } = visit;
  const [where, place, phone] = clinic ? [clinic.name, clinic.address, clinic.phone ?? line] : [brand, usual, line];
  const router = useRouter();
  const [mode, setMode] = useState<"look" | "move" | "cancel">("look");
  const [slot, setSlot] = useState<Slot | null>(null);
  const [reason, setReason] = useState("");
  const [said, setSaid] = useState<"moved" | "cancelled" | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (action: () => Promise<Result<unknown>>, done?: "moved" | "cancelled") =>
    start(async () => {
      const result = await action();
      setFailure(result.ok ? null : result);
      if (!result.ok) return;
      if (done) setSaid(done);
      setMode("look");
      router.refresh();
    });
  // The access is a link or an id, the same for as long as this page is open.
  const asked = JSON.stringify(by);
  const load = useCallback((firstDay: string) => moveWeekAction(JSON.parse(asked), firstDay), [asked]);
  const live = visit.status === "scheduled" || visit.status === "requested";
  const confirmed = visit.confirmation === "online";

  if (mode === "move") {
    return (
      <div className="flex flex-col gap-4 pb-6">
        <h1 className="text-2xl font-semibold">{t("clinic.visit.moveTitle")}</h1>
        <TimePicker firstDay={today} lastDay={addDay(today, 365)} load={load} value={slot} who={visit.employees.join(", ")} onPick={setSlot} />
        <Refusal failure={failure} />
        <div className={`${bar} flex gap-2`}>
          <button type="button" className={`${outline} flex-1`} onClick={() => setMode("look")}>{t("common.back")}</button>
          <button type="button" className={`${primary} flex-1`} disabled={!slot || busy} onClick={() => run(() => moveToAction(by, { day: slot!.day, minute: slot!.minute }), "moved")}>{t("clinic.visit.moveHere")}</button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4 pb-10">
      <h1 className="text-2xl font-semibold text-balance">{t(visit.over && live ? "clinic.visit.past" : `clinic.visit.title.${visit.status}`)}</h1>
      {said && <p role="status" className="rounded-lg bg-accent-soft px-4 py-3 text-sm">{t(`clinic.visit.${said}`)}</p>}
      {visit.day && (
        <WhenCard day={visit.day} time={visit.time}>
          <p className="font-semibold">{visit.services.join(", ")}</p>
          {visit.employees.length > 0 && <p className="text-muted">{visit.employees.join(", ")}</p>}
          <p className="tabular mt-1.5 text-muted">{t("clinic.public.number", { number: visit.number })}</p>
        </WhenCard>
      )}
      <PlaceCard name={visit.address ? t("clinic.public.address") : where} address={visit.address ?? place} />
      {visit.meetingUrl && !visit.over && <a href={visit.meetingUrl} target="_blank" rel="noreferrer" className={primary}><Icon name="video" size={20} /> {t("clinic.visit.join")}</a>}
      {live && !visit.over && visit.deposit > 0 && (
        <InfoCard icon="card" title={t("clinic.public.payTitle")}>
          <p className="flex items-center justify-between gap-3 rounded-lg border border-rule px-4 py-3 text-sm"><span>{t("clinic.public.depositAmount")}</span><span className="tabular font-semibold">{formatMoney(visit.deposit)}</span></p>
          <p className="mt-3 text-sm whitespace-pre-line text-muted">{payWords ?? t("clinic.public.payAsk")}</p>
        </InfoCard>
      )}
      {live && visit.forms.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">{t("clinic.visit.forms")}</h2>
          <ul className="flex flex-col gap-2">
            {visit.forms.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 rounded-xl border border-rule bg-surface py-1.5 pr-2 pl-4 text-sm">
                <span className="font-medium">{f.name}</span>
                <button type="button" className={plain} disabled={busy} onClick={() => start(async () => { const r = await openFormAction(by, f.id); if (r.ok) router.push(`/book/form/${r.data}`); else setFailure(r); })}>{t("clinic.form.fill")}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Refusal failure={failure} />
      {live && !visit.over && mode === "look" && (
        <div className="flex flex-col gap-2.5">
          {visit.status === "scheduled" && (confirmed
            ? <p className="flex min-h-12 items-center justify-center gap-2 rounded-lg bg-accent-soft font-semibold"><Icon name="check" size={20} /> {t("clinic.visit.confirmed")}</p>
            : <button type="button" className={`${primary} min-h-12`} disabled={busy} onClick={() => run(() => comingAction(by))}>{t("clinic.visit.confirm")}</button>)}
          {visit.mayMove && <button type="button" className={outline} onClick={() => { setSaid(null); setFailure(null); setMode("move"); }}>{t("clinic.visit.move")}</button>}
          {visit.mayCancel && <button type="button" className={danger} onClick={() => { setSaid(null); setFailure(null); setMode("cancel"); }}>{t("clinic.visit.cancel")}</button>}
          {!(visit.mayMove && visit.mayCancel) && phone && <p className="text-center text-sm text-muted">{t("clinic.visit.askUs", { phone })}</p>}
        </div>
      )}
      {mode === "cancel" && (
        <div className="flex flex-col gap-3 rounded-xl border border-rule bg-surface p-4">
          <p className="font-semibold">{t("clinic.visit.cancelSure")}</p>
          <Field label={t("clinic.visit.cancelWhy")}><input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} className={inputClass} /></Field>
          <div className="flex gap-2">
            <button type="button" className={`${outline} flex-1`} onClick={() => setMode("look")}>{t("clinic.visit.keep")}</button>
            <button type="button" className={`${danger} flex-1`} disabled={busy} onClick={() => run(() => callOffAction(by, reason || null), "cancelled")}>{t("clinic.visit.cancelYes")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
