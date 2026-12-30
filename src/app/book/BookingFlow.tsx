"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/components/ui";
import { addDay, formatClock } from "@/lib/attendance/schedule";
import type { BookingCatalogue } from "@/lib/dal/clinic/online";
import { formatMoney } from "@/lib/format/money";
import type { Failure } from "@/app/(clinic)/clinic/result";
import { Check } from "@/app/(clinic)/_ui/fields";
import { Icon } from "@/app/(clinic)/_ui/icons";
import { iconButton, pill, plain, Refusal } from "@/app/(clinic)/_ui/parts";
import { longDay, monthName, weekdayName } from "@/app/(clinic)/_ui/time";
import { isoWeekday } from "@/lib/attendance/schedule";
import { sendBookingAction, slotsAction } from "./actions";

type Step = "services" | "time" | "details" | "done";
type Day = { day: string; slots: Array<{ minute: number; employees: string[] }> };

/** Four short screens for someone who has never seen the app and never will again. */
export function BookingFlow({ catalogue, brand, phone }: { catalogue: BookingCatalogue; brand: string; phone: string | null }) {
  const t = useTranslations();
  const locale = useLocale();
  const [step, setStep] = useState<Step>("services");
  const [employee, setEmployee] = useState("");
  const [category, setCategory] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [slot, setSlot] = useState<{ day: string; minute: number; employees: string[] } | null>(null);
  const [client, setClient] = useState({ firstName: "", lastName: "", phone: "", email: "" });
  const [notes, setNotes] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [sent, setSent] = useState<{ number: string; status: string; employees: string[] } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const top = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    window.scrollTo({ top: 0 });
    top.current?.focus();
  }, [step]);

  const chosen = picked.map((id) => catalogue.services.find((s) => s.id === id)!);
  // Whoever was picked does what they can; the rest goes to who is free.
  const choices = chosen.map((s) => ({ serviceId: s.id, employeeId: employee && s.employeeIds.includes(employee) ? employee : null }));
  const minutes = chosen.reduce((sum, s) => sum + s.minutes, 0);
  const price = chosen.every((s) => s.price != null) ? chosen.reduce((sum, s) => sum + s.price!, 0) : null;
  const deposit = chosen.reduce((sum, s) => sum + s.deposit, 0);
  const who = catalogue.employees.find((e) => e.id === employee)?.name ?? t("clinic.public.firstAvailable");
  const offered = catalogue.services.filter((s) => s.employeeIds.length > 0 && (!employee || s.employeeIds.includes(employee)));
  const groups = [...new Set(offered.map((s) => s.category))];

  const send = () =>
    start(async () => {
      const result = await sendBookingAction({ day: slot!.day, minute: slot!.minute, choices, client, notes, acceptPolicy: agreed });
      if (result.ok) { setSent(result.data); setFailure(null); setStep("done"); return; }
      setFailure(result);
      if (result.code === "slot_taken") { setSlot(null); setStep("time"); }
    });
  const heading = (text: string, back?: Step) => (
    <div className="flex items-center gap-1 pb-4">
      {back && <button type="button" className={`${iconButton} -ml-2`} aria-label={t("common.back")} onClick={() => { setFailure(null); setStep(back); }}><Icon name="left" size={24} /></button>}
      <h1 ref={top} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">{text}</h1>
    </div>
  );
  const bar = (label: string, enabled: boolean, onClick: () => void) => (
    <div className="sticky bottom-0 -mx-4 mt-auto border-t border-rule bg-surface px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:rounded-t-xl sm:border-x">
      <p className="font-semibold">{chosen.length ? chosen.map((s) => s.name).join(", ") : t("clinic.public.nothingPicked")}</p>
      {chosen.length > 0 && (
        <p className="tabular text-sm text-muted">{[slot ? t("clinic.public.with", { name: slot.employees.join(", ") }) : employee ? t("clinic.public.with", { name: who }) : who, t("clinic.minutes", { n: minutes }), price != null ? formatMoney(price) : null].filter(Boolean).join(" · ")}</p>
      )}
      <button type="button" className={`${pill} mt-2.5 w-full`} disabled={!enabled} onClick={onClick}>{label}</button>
    </div>
  );

  if (step === "done" && sent && slot) {
    return (
      <div className="m-auto w-full max-w-md pb-24 text-center">
        <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-accent text-accent-contrast"><Icon name="check" size={32} /></span>
        <h1 ref={top} tabIndex={-1} className="mt-4 text-2xl font-semibold outline-none">{t(sent.status === "requested" ? "clinic.public.requested" : "clinic.public.booked")}</h1>
        <p className="mt-2 text-muted">{t(sent.status === "requested" ? "clinic.public.requestedHint" : "clinic.public.bookedHint", { name: brand })}</p>
        <div className="mt-5 rounded-lg border border-rule bg-surface p-4 text-left">
          <p className="font-semibold">{chosen.map((s) => s.name).join(", ")}</p>
          <p className="tabular mt-1">{longDay(slot.day, locale)}, {formatClock(slot.minute)}</p>
          <p className="text-muted">{t("clinic.public.with", { name: sent.employees.join(", ") })}</p>
          <p className="tabular mt-2 text-sm text-muted">{t("clinic.public.number", { number: sent.number })}</p>
        </div>
        {phone && <p className="mt-4 text-sm text-muted">{t("clinic.public.contact", { phone })}</p>}
        <button type="button" className={`${plain} mt-3`} onClick={() => { setPicked([]); setSlot(null); setSent(null); setNotes(""); setAgreed(false); setStep("services"); }}>{t("clinic.public.another")}</button>
      </div>
    );
  }

  if (step === "time") {
    return (
      <>
        {heading(t("clinic.public.selectTime"), "services")}
        <Refusal failure={failure} />
        <TimePicker
          firstDay={catalogue.firstDay} lastDay={catalogue.lastDay} choices={choices} value={slot} who={who}
          onEditEmployee={() => setStep("services")} onPick={(s) => { setSlot(s); setFailure(null); }}
        />
        {bar(t("clinic.public.toReview"), slot != null, () => setStep("details"))}
      </>
    );
  }

  if (step === "details" && slot) {
    const ready = client.firstName.trim() !== "" && client.phone.trim() !== "" && (!catalogue.policy || agreed);
    return (
      <>
        {heading(t("clinic.public.review"), "time")}
        <div className="flex flex-col gap-5 pb-6">
          <div className="rounded-lg border border-rule bg-surface p-4">
            <p className="tabular font-semibold">{longDay(slot.day, locale)}, {formatClock(slot.minute)}</p>
            <ul className="mt-2 flex flex-col gap-1.5 text-sm">
              {chosen.map((s) => <li key={s.id} className="flex justify-between gap-3"><span>{s.name} <span className="text-muted">· {t("clinic.minutes", { n: s.minutes })}</span></span>{s.price != null && <span className="tabular shrink-0">{formatMoney(s.price)}</span>}</li>)}
            </ul>
            <p className="mt-2 text-sm text-muted">{t("clinic.public.with", { name: slot.employees.join(", ") })}</p>
            {deposit > 0 && <p className="mt-2 text-sm">{t("clinic.public.deposit", { amount: formatMoney(deposit) })}</p>}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("clinic.client.firstName")} required><input value={client.firstName} maxLength={120} autoComplete="given-name" onChange={(e) => setClient({ ...client, firstName: e.target.value })} className={inputClass} /></Field>
            <Field label={t("clinic.client.lastName")}><input value={client.lastName} maxLength={120} autoComplete="family-name" onChange={(e) => setClient({ ...client, lastName: e.target.value })} className={inputClass} /></Field>
            <Field label={t("clinic.client.phone")} required><input type="tel" value={client.phone} maxLength={40} autoComplete="tel" onChange={(e) => setClient({ ...client, phone: e.target.value })} className={inputClass} /></Field>
            <Field label={t("clinic.client.email")}><input type="email" value={client.email} maxLength={200} autoComplete="email" onChange={(e) => setClient({ ...client, email: e.target.value })} className={inputClass} /></Field>
            <div className="sm:col-span-2"><Field label={t("clinic.public.notes")}><textarea rows={2} value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} className={inputClass} /></Field></div>
          </div>
          {catalogue.policy && (
            <div>
              <h2 className="text-sm font-semibold">{t("clinic.settings.policy")}</h2>
              <p className="mt-1 max-h-40 overflow-y-auto rounded-md border border-rule bg-surface p-3 text-sm whitespace-pre-wrap">{catalogue.policy}</p>
              <Check checked={agreed} onChange={setAgreed}>{t("clinic.public.agree")}</Check>
            </div>
          )}
          <p className="text-xs text-muted">{t("clinic.public.privacy", { name: brand })}</p>
          <Refusal failure={failure} />
        </div>
        {bar(busy ? t("common.loading") : t(catalogue.approval ? "clinic.public.sendRequest" : "clinic.public.bookNow"), ready && !busy, send)}
      </>
    );
  }

  return (
    <>
      <h1 ref={top} tabIndex={-1} className="text-2xl leading-tight tracking-tight outline-none">{t("clinic.public.bookingWith")}{" "}<span className="block font-semibold">{brand}</span></h1>
      {catalogue.approval && <p className="mt-4 rounded-md bg-accent-soft px-4 py-3 text-sm">{t("clinic.public.approvalNote")}</p>}
      {catalogue.employees.length > 1 && (
        <div className="mt-5">
          <Field label={t("clinic.public.byEmployee")}>
            <select value={employee} onChange={(e) => { setEmployee(e.target.value); setSlot(null); }} className={inputClass}>
              <option value="">{t("clinic.book.allEmployees")}</option>
              {catalogue.employees.map((e) => <option key={e.id} value={e.id}>{e.name}{e.title ? ` – ${e.title}` : ""}</option>)}
            </select>
          </Field>
        </div>
      )}
      {groups.length > 1 && (
        <div className="mt-5">
          <p className="mb-1.5 text-sm font-medium">{t("clinic.public.byCategory")}</p>
          <div className="flex flex-wrap gap-2">
            {groups.map((g) => <button key={g} type="button" aria-pressed={category === g} onClick={() => setCategory(category === g ? "" : g)} className={`min-h-11 rounded-md px-4 text-sm font-medium ${category === g ? "bg-accent text-accent-contrast" : "bg-accent-soft"}`}>{g}</button>)}
          </div>
        </div>
      )}
      <div className="pb-6">
        {groups.filter((g) => !category || !groups.includes(category) || g === category).map((g) => (
          <section key={g} className="mt-6">
            <h2 className="mb-2 text-lg font-semibold">{g}</h2>
            <ul className="flex flex-col gap-2.5">
              {offered.filter((s) => s.category === g).map((s) => {
                const on = picked.includes(s.id);
                return (
                  <li key={s.id}>
                    <button
                      type="button" aria-pressed={on} disabled={!on && picked.length >= 6} onClick={() => { setPicked(on ? picked.filter((x) => x !== s.id) : [...picked, s.id]); setSlot(null); }}
                      className={`flex w-full items-center gap-3 rounded-xl border bg-surface p-4 text-left disabled:opacity-50 ${on ? "border-accent ring-1 ring-accent" : "border-rule hover:border-accent"}`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{s.name}</span>
                        {s.description && <span className="mt-0.5 block text-sm text-muted">{s.description}</span>}
                        <span className="tabular mt-1 block text-sm text-muted">{[t("clinic.minutes", { n: s.minutes }), s.price != null ? formatMoney(s.price) : null].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${on ? "bg-accent text-accent-contrast" : "bg-navy text-white"}`}><Icon name={on ? "check" : "plus"} /></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {offered.length === 0 && <p className="mt-8 text-center text-muted">{t("clinic.public.noServices")}</p>}
      </div>
      {bar(t("clinic.public.toTime"), chosen.length > 0, () => setStep("time"))}
    </>
  );
}

function TimePicker({ firstDay, lastDay, choices, value, who, onPick, onEditEmployee }: {
  firstDay: string; lastDay: string; choices: Array<{ serviceId: string; employeeId: string | null }>; who: string;
  value: { day: string; minute: number } | null; onPick: (slot: { day: string; minute: number; employees: string[] } | null) => void; onEditEmployee: () => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [from, setFrom] = useState(value && value.day > addDay(firstDay, 6) ? value.day : firstDay);
  const [day, setDay] = useState<string | null>(value?.day ?? null);
  const [week, setWeek] = useState<{ from: string; days: Day[] } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const asked = JSON.stringify(choices);
  useEffect(() => {
    let live = true;
    void slotsAction({ firstDay: from, choices: JSON.parse(asked) }).then((result) => {
      if (!live) return;
      if (!result.ok) { setFailure(result); setWeek({ from, days: [] }); return; }
      setFailure(null);
      setWeek({ from, days: result.data });
      // Straight to the first day with something free.
      setDay((now) => (now && result.data.some((d) => d.day === now && d.slots.length) ? now : (result.data.find((d) => d.slots.length)?.day ?? null)));
    });
    return () => { live = false; };
  }, [from, asked]);
  const loading = week?.from !== from;
  const slots = loading ? [] : (week.days.find((d) => d.day === day)?.slots ?? []);
  const parts = [
    ["morning", slots.filter((s) => s.minute < 720)], ["afternoon", slots.filter((s) => s.minute >= 720 && s.minute < 1020)], ["evening", slots.filter((s) => s.minute >= 1020)],
  ] as const;
  return (
    <div className="flex flex-col gap-5 pb-6">
      <div className="flex items-center justify-between rounded-lg border border-rule bg-surface px-4 py-2">
        <div><p className="text-xs text-muted">{t("clinic.book.with")}</p><p className="font-medium">{who}</p></div>
        <button type="button" className={plain} onClick={onEditEmployee}>{t("common.edit")}</button>
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between">
          <p className="text-lg font-semibold">{monthName(day ?? from, locale)}</p>
          <label className="flex items-center gap-2 text-sm text-muted"><span className="sr-only">{t("common.date")}</span><input type="date" min={firstDay} max={lastDay} value={day ?? from} onChange={(e) => { const v = e.target.value; if (v >= firstDay && v <= lastDay) { setFrom(v); setDay(v); onPick(null); } }} className="tabular min-h-11 rounded-md border border-rule bg-surface px-2 text-base" /></label>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className={`${iconButton} -ml-2 w-8!`} aria-label={t("clinic.public.earlier")} disabled={from <= firstDay} onClick={() => { setFrom(addDay(from, -7) < firstDay ? firstDay : addDay(from, -7)); onPick(null); }}><Icon name="left" /></button>
          <div className="grid flex-1 grid-cols-7 gap-1 sm:gap-2">
            {Array.from({ length: 7 }, (_, i) => addDay(from, i)).map((d) => {
              const free = !loading && (week.days.find((x) => x.day === d)?.slots.length ?? 0) > 0;
              const on = d === day && free;
              return (
                <button key={d} type="button" disabled={!free} aria-pressed={on} aria-label={longDay(d, locale)} onClick={() => { setDay(d); onPick(null); }} className={`flex h-16 flex-col items-center justify-center rounded-lg text-sm ${on ? "bg-accent text-accent-contrast" : free ? "bg-accent-soft" : "text-faint"}`}>
                  <span className="text-[0.7rem] uppercase">{weekdayName(isoWeekday(d), locale)}</span><span className="tabular text-lg font-semibold">{Number(d.slice(8))}</span>
                </button>
              );
            })}
          </div>
          <button type="button" className={`${iconButton} -mr-2 w-8!`} aria-label={t("clinic.public.later")} disabled={addDay(from, 7) > lastDay} onClick={() => { setFrom(addDay(from, 7)); onPick(null); }}><Icon name="right" /></button>
        </div>
      </div>
      <Refusal failure={failure} />
      <div aria-live="polite" className="min-h-40">
        {loading && <p className="py-8 text-center text-muted">{t("common.loading")}</p>}
        {!loading && !failure && slots.length === 0 && <p className="py-8 text-center text-muted">{t("clinic.public.noTimes")}</p>}
        <div className="grid grid-cols-3 gap-2 sm:gap-4">
          {slots.length > 0 && parts.map(([name, list]) => (
            <div key={name}>
              <h2 className="mb-2 text-center text-sm font-semibold">{t(`clinic.public.${name}`)}</h2>
              <ul className="flex flex-col gap-2">
                {list.map((s) => {
                  const on = value?.day === day && value?.minute === s.minute;
                  return <li key={s.minute}><button type="button" aria-pressed={on} onClick={() => onPick({ day: day!, ...s })} className={`tabular min-h-11 w-full rounded-lg border text-sm font-medium ${on ? "border-accent bg-accent text-accent-contrast" : "border-rule bg-surface hover:border-accent"}`}>{formatClock(s.minute)}</button></li>;
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
