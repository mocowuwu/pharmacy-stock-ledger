"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition, type ComponentProps } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatClock } from "@/lib/attendance/schedule";
import { clinicPath } from "@/lib/branches/ids";
import type { BookingCatalogue, BookingLook } from "@/lib/dal/clinic/online";
import { formatMoney } from "@/lib/format/money";
import type { Failure } from "@/app/(clinic)/clinic/result";
import { Check } from "@/app/(clinic)/_ui/fields";
import { Icon } from "@/app/(clinic)/_ui/icons";
import { Avatar, Refusal } from "@/app/(clinic)/_ui/parts";
import { InfoCard, PlaceCard, WhenCard } from "./_ui/cards";
import { bar, card, iconButton, outline, plain, primary } from "./_ui/look";
import { TimePicker, type Slot } from "./_ui/TimePicker";
import { accountLinkAction, clientSignOutAction, nextDayAction, sendBookingAction, slotsAction } from "./actions";

type Step = "services" | "time" | "details" | "done";

/** Four short screens for someone who has never seen the app and never will again. */
export function BookingFlow({ catalogue, brand, look, service }: { catalogue: BookingCatalogue; brand: string; look: BookingLook; service: string | null }) {
  const t = useTranslations();
  const { me, at, own } = look;
  const clinic = at?.id ?? own;
  const account = clinicPath("/book/account", own);
  const phone = at?.phone ?? look.phone;
  const place = <PlaceCard name={at?.name ?? brand} address={at ? at.address : look.place} />;
  const [step, setStep] = useState<Step>("services");
  const [employee, setEmployee] = useState("");
  const [category, setCategory] = useState("");
  const [picked, setPicked] = useState<string[]>(service ? [service] : []);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [client, setClient] = useState({ firstName: me?.firstName ?? "", lastName: me?.lastName ?? "", phone: me?.phone ?? "", email: me?.email ?? "" });
  const [address, setAddress] = useState(me?.address ?? "");
  const [notes, setNotes] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [sent, setSent] = useState<{ number: string; status: string; employees: string[]; meetingUrl: string | null } | null>(null);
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
  const asked = JSON.stringify(choices);
  const minutes = chosen.reduce((sum, s) => sum + s.minutes, 0);
  const price = chosen.every((s) => s.price != null) ? chosen.reduce((sum, s) => sum + s.price!, 0) : null;
  const deposit = chosen.reduce((sum, s) => sum + s.deposit, 0);
  const who = catalogue.employees.find((e) => e.id === employee)?.name ?? t("clinic.public.firstAvailable");
  /** Who does at least one of the things chosen. */
  const able = catalogue.employees.filter((e) => chosen.some((s) => s.employeeIds.includes(e.id)));
  const offered = catalogue.services.filter((s) => s.employeeIds.length > 0 && (!employee || s.employeeIds.includes(employee)));
  const pictureOf = (name: string) => catalogue.services.find((s) => s.category === name)?.picture;
  const groups = [...new Set(offered.map((s) => s.category))];

  const send = () =>
    start(async () => {
      const result = await sendBookingAction({ clinic, day: slot!.day, minute: slot!.minute, choices, client, notes, address: catalogue.askAddress ? address : null, acceptPolicy: agreed });
      if (result.ok) { setSent(result.data); setFailure(null); setStep("done"); return; }
      setFailure(result);
      if (result.code === "slot_taken") { setSlot(null); setStep("time"); }
    });
  const heading = (text: string, back?: Step) => (
    <div className="flex items-center gap-2 pb-5">
      {back && <button type="button" className={`${iconButton} -ml-2.5`} aria-label={t("common.back")} onClick={() => { setFailure(null); setStep(back); }}><Icon name="left" size={26} /></button>}
      <h1 ref={top} tabIndex={-1} className="text-xl outline-none">{text}</h1>
    </div>
  );
  const foot = (label: string, enabled: boolean, onClick: () => void) => (
    <div className={bar}>
      <p className="font-semibold">{chosen.map((s) => s.name).join(", ")}</p>
      <p className="tabular text-sm text-muted">{t("clinic.public.with", { name: slot ? slot.employees.join(", ") : who })}</p>
      <p className="tabular text-sm text-muted">{[t("clinic.minutes", { n: minutes }), price != null ? formatMoney(price) : null].filter(Boolean).join(" · ")}</p>
      <button type="button" className={`${primary} mt-3 w-full`} disabled={!enabled} onClick={onClick}>{label}</button>
    </div>
  );
  const visit = (names: string[]) => slot && (
    <WhenCard day={slot.day} time={formatClock(slot.minute)}>
      <ul className="flex flex-col gap-1.5">
        {chosen.map((s) => (
          <li key={s.id} className="flex justify-between gap-3">
            <span><span className="block font-semibold">{s.name}</span><span className="text-muted">{t("clinic.minutes", { n: s.minutes })}</span></span>
            {s.price != null && <span className="tabular shrink-0">{formatMoney(s.price)}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-muted">{names.join(", ")}</p>
    </WhenCard>
  );

  if (step === "done" && sent && slot) {
    return (
      <div className="flex w-full flex-col gap-4 pb-12">
        <div className="pt-4 pb-2 text-center">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-(--button) text-(--button-ink)"><Icon name="check" size={32} /></span>
          <h1 ref={top} tabIndex={-1} className="mt-4 text-2xl font-semibold outline-none">{t(sent.status === "requested" ? "clinic.public.requested" : "clinic.public.booked")}</h1>
          <p className="mt-2 text-muted">{t(sent.status === "requested" ? "clinic.public.requestedHint" : "clinic.public.bookedHint", { name: brand })}</p>
          <p className="tabular mt-1 text-sm text-muted">{t("clinic.public.number", { number: sent.number })}</p>
        </div>
        {visit(sent.employees)}
        {place}
        {sent.meetingUrl && <a href={sent.meetingUrl} target="_blank" rel="noreferrer" className={outline}><Icon name="video" size={20} />{t("clinic.public.videoLink")}</a>}
        {deposit > 0 && <Deposit amount={deposit} words={catalogue.payWords} number={sent.number} />}
        {look.accounts && !me && <MakeAccount email={client.email} clinic={own} />}
        {me && <Link href={account} className={outline}>{t("clinic.account.title")}</Link>}
        <button type="button" className={plain} onClick={() => { setPicked([]); setSlot(null); setSent(null); setNotes(""); setAgreed(false); setStep("services"); }}>{t("clinic.public.another")}</button>
        {phone && <p className="text-center text-sm text-muted">{t("clinic.public.contact", { phone })}</p>}
      </div>
    );
  }

  if (step === "time") {
    return (
      <>
        {heading(t("clinic.public.selectTime"), "services")}
        <Refusal failure={failure} />
        <Times
          firstDay={catalogue.firstDay} lastDay={catalogue.lastDay} asked={asked} clinic={clinic} value={slot} who={who} onPick={(s) => { setSlot(s); setFailure(null); }}
          staff={able.length > 1 || employee ? { options: able, value: employee, onChange: (id) => { setEmployee(id); setSlot(null); } } : undefined}
        />
        {foot(t("clinic.public.toReview"), slot != null, () => setStep("details"))}
      </>
    );
  }

  if (step === "details" && slot) {
    const ready = client.firstName.trim() !== "" && client.phone.trim() !== "" && (!catalogue.requireEmail || client.email.trim() !== "") && (!catalogue.policy || agreed);
    const asks = !me || !me.phone || !me.email || catalogue.askAddress;
    return (
      <>
        {heading(t("clinic.public.review"), "time")}
        <div className="flex flex-col gap-4 pb-6">
          {me && (
            <p className="flex flex-wrap items-center justify-center gap-x-2 text-center">
              <span className="min-w-0 break-words">{me.email ?? me.phone ?? me.firstName}</span>
              <button type="button" className={`${plain} text-muted!`} onClick={() => start(async () => { await clientSignOutAction(); window.location.reload(); })}>{t("clinic.public.notYou")}</button>
            </p>
          )}
          {visit(slot.employees)}
          {place}
          {asks && (
            <InfoCard icon="clients" title={t("clinic.public.yourDetails")}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {!me && <><Field label={t("clinic.client.firstName")} required><input value={client.firstName} maxLength={120} autoComplete="given-name" onChange={(e) => setClient({ ...client, firstName: e.target.value })} className={inputClass} /></Field>
                <Field label={t("clinic.client.lastName")}><input value={client.lastName} maxLength={120} autoComplete="family-name" onChange={(e) => setClient({ ...client, lastName: e.target.value })} className={inputClass} /></Field></>}
                {!me?.phone && <Field label={t("clinic.client.phone")} required><input type="tel" value={client.phone} maxLength={40} autoComplete="tel" onChange={(e) => setClient({ ...client, phone: e.target.value })} className={inputClass} /></Field>}
                {!me?.email && <Field label={t("clinic.client.email")} required={catalogue.requireEmail}><input type="email" value={client.email} maxLength={200} autoComplete="email" onChange={(e) => setClient({ ...client, email: e.target.value })} className={inputClass} /></Field>}
                {catalogue.askAddress && <div className="sm:col-span-2"><Field label={t("clinic.public.address")} hint={t("clinic.public.addressHint")}><textarea rows={2} value={address} maxLength={500} autoComplete="street-address" onChange={(e) => setAddress(e.target.value)} className={inputClass} /></Field></div>}
              </div>
              <p className="mt-3 text-xs text-muted">{t("clinic.public.privacy", { name: brand })}</p>
            </InfoCard>
          )}
          <label className="flex flex-col gap-2 text-sm font-semibold">{t("clinic.public.notes")}
            <textarea rows={4} value={notes} maxLength={300} placeholder={t("clinic.public.notesHint")} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-xl border border-rule bg-surface p-3 text-base font-normal outline-none placeholder:text-muted focus:border-accent pointer-fine:text-sm" />
          </label>
          {catalogue.policy && (
            <InfoCard icon="shield" title={t("clinic.public.policy")}>
              <p className="max-h-48 overflow-y-auto text-sm leading-relaxed whitespace-pre-wrap">{catalogue.policy}</p>
              <div className="mt-1"><Check checked={agreed} onChange={setAgreed}>{t("clinic.public.agree")}</Check></div>
            </InfoCard>
          )}
          {deposit > 0 && <Deposit amount={deposit} words={catalogue.payWords} />}
          <Refusal failure={failure} />
        </div>
        <div className={bar}><button type="button" className={`${primary} w-full`} disabled={!ready || busy} onClick={send}>{busy ? t("common.loading") : t(catalogue.approval ? "clinic.public.sendRequest" : "clinic.public.bookNow")}</button></div>
      </>
    );
  }

  const person = catalogue.employees.find((e) => e.id === employee);
  return (
    <>
      <h1 ref={top} tabIndex={-1} className="text-xl leading-snug outline-none">{t("clinic.public.bookingWith")}{" "}<span className="block font-semibold">{brand}</span></h1>
      {at && (
        <p className="mt-3 flex items-center gap-2 text-sm">
          <Icon name="pin" size={20} className="shrink-0 text-accent" /><span className="min-w-0 flex-1 font-semibold">{at.name}</span>
          <Link href={picked.length ? `/book?service=${picked[0]}` : "/book"} className={plain}>{t("clinic.public.otherClinic")}</Link>
        </p>
      )}
      {look.accounts && (
        <div className="mt-4 flex items-center justify-between gap-3 bg-accent-soft px-4 py-3">
          <p className="min-w-0 text-sm"><span className="block font-semibold">{t(me ? "clinic.public.welcomeTitle" : "clinic.public.haveAccount")}</span>{t(me ? "clinic.public.welcomeHint" : "clinic.public.haveAccountHint")}</p>
          <Link href={account} className={primary}>{t(me ? "clinic.public.myProfile" : "clinic.account.signIn")}</Link>
        </div>
      )}
      {look.welcome && <p className="mt-4 whitespace-pre-line">{look.welcome}</p>}
      {catalogue.approval && <p className="mt-4 text-sm text-muted">{t("clinic.public.approvalNote")}</p>}
      {catalogue.employees.length > 1 && (
        <label className="mt-5 flex flex-col gap-2 text-sm font-semibold">{t("clinic.public.byEmployee")}
          <select value={employee} onChange={(e) => { setEmployee(e.target.value); setSlot(null); }} className={`${inputClass} min-h-11! font-normal`}>
            <option value="">{t("clinic.book.allEmployees")}</option>
            {catalogue.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
      )}
      {person && (person.photo || person.title) && (
        <p className="mt-3 flex items-center gap-3 text-sm">
          {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
          {person.photo ? <img src={`/book/image/${person.photo}`} alt="" className="h-12 w-12 rounded-full object-cover" /> : <Avatar name={person.name} />}
          <span><span className="block font-semibold">{person.name}</span>{person.title && <span className="text-muted">{person.title}</span>}</span>
        </p>
      )}
      {groups.length > 1 && (
        <div className="mt-5">
          <p className="mb-2 text-sm font-semibold">{t("clinic.public.byCategory")}</p>
          <div className="flex flex-wrap gap-2">
            {groups.map((g) => <button key={g} type="button" aria-pressed={category === g} onClick={() => setCategory(category === g ? "" : g)} className={`min-h-11 rounded px-4 text-sm pointer-fine:min-h-9 ${category === g ? "bg-(--button) text-(--button-ink)" : "bg-surface-2 hover:bg-accent-soft"}`}>{g}</button>)}
          </div>
        </div>
      )}
      <div className="pb-8">
        {groups.filter((g) => !category || !groups.includes(category) || g === category).map((g) => (
          <section key={g} className="mt-6">
            <h2 className="mb-2.5 flex items-center gap-3 text-lg font-semibold">
              {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
              {pictureOf(g) && <img src={`/book/image/${pictureOf(g)}`} alt="" className="h-12 w-12 rounded-lg object-cover" />}{g}
            </h2>
            <ul className="flex flex-col gap-3">
              {offered.filter((s) => s.category === g).map((s) => {
                const on = picked.includes(s.id);
                return (
                  <li key={s.id}>
                    <button
                      type="button" aria-pressed={on} disabled={!on && picked.length >= 6} onClick={() => { setPicked(on ? picked.filter((x) => x !== s.id) : [...picked, s.id]); setSlot(null); }}
                      className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3.5 text-left disabled:opacity-50 ${on ? "border-accent bg-accent-soft" : "border-rule bg-surface hover:border-accent"}`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{s.name}{s.video && <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 align-middle text-xs font-medium"><Icon name="video" size={14} />{t("clinic.public.byVideo")}</span>}</span>
                        {s.description && <span className="mt-0.5 block text-sm text-muted">{s.description}</span>}
                        <span className="tabular mt-1.5 block text-sm text-muted">{[t("clinic.minutes", { n: s.minutes }), s.price != null ? formatMoney(s.price) : null].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-contrast"><Icon name={on ? "check" : "plus"} /></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {offered.length === 0 && <p className="mt-8 text-center text-muted">{t("clinic.public.noServices")}</p>}
      </div>
      {chosen.length > 0 && foot(t("clinic.public.toTime"), true, () => setStep("time"))}
    </>
  );
}

/** What has to be paid ahead, and how. No card is taken here: the clinic says where to send it. */
function Deposit({ amount, words, number }: { amount: number; words: string | null; number?: string }) {
  const t = useTranslations();
  return (
    <InfoCard icon="card" title={t("clinic.public.payTitle")} side={<span className="inline-flex items-center gap-1.5 rounded-lg bg-[#fdf0c4] px-2.5 py-1 text-sm font-semibold text-[#7a4b00]"><Icon name="info" size={16} />{t("clinic.public.actionRequired")}</span>}>
      <p className="rounded-lg bg-surface-2 p-3 text-sm">{t("clinic.public.depositNeeded")}</p>
      <p className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-rule px-4 py-3 text-sm"><span>{t("clinic.public.depositAmount")}</span><span className="tabular font-semibold">{formatMoney(amount)}</span></p>
      <p className="mt-3 text-sm whitespace-pre-line text-muted">{words ?? t("clinic.public.payAsk")}</p>
      {number && <p className="tabular mt-1 text-sm text-muted">{t("clinic.public.payNumber", { number })}</p>}
    </InfoCard>
  );
}

/** Offered after booking. The answer is the same for everybody, so it says nothing about who is already a client. */
function MakeAccount({ email: known, clinic }: { email: string; clinic: string | null }) {
  const t = useTranslations();
  const [email, setEmail] = useState(known);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  if (done) return <p role="status" className="rounded-xl bg-accent-soft p-4 text-sm">{t("clinic.account.linkSent")}</p>;
  return (
    <form className={`${card} p-4`} onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await accountLinkAction(email, clinic); if (r.ok) setDone(true); else setFailure(r); }); }}>
      <p className="font-semibold">{t("clinic.account.make")}</p>
      <p className="mt-1 mb-3 text-sm text-muted">{t("clinic.account.makeHint")}</p>
      <Field label={t("clinic.client.email")}><input type="email" required value={email} maxLength={200} autoComplete="email" onChange={(e) => setEmail(e.target.value)} className={inputClass} /></Field>
      <Refusal failure={failure} />
      <button className={`${outline} mt-3 w-full`} disabled={busy}>{t("clinic.account.sendLink")}</button>
    </form>
  );
}

/** The free times for what is being booked, asked for again only when that changes. */
function Times({ asked, clinic, ...rest }: { asked: string; clinic: string | null } & Omit<ComponentProps<typeof TimePicker>, "load" | "next">) {
  const load = useCallback((firstDay: string) => slotsAction({ clinic, firstDay, choices: JSON.parse(asked) }), [asked, clinic]);
  const next = useCallback((firstDay: string) => nextDayAction({ clinic, firstDay, choices: JSON.parse(asked) }), [asked, clinic]);
  return <TimePicker {...rest} load={load} next={next} />;
}
