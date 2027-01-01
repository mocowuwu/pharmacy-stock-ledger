"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatClock } from "@/lib/attendance/schedule";
import type { KioskCatalogue } from "@/lib/clinic/kiosk";
import { formatMoney } from "@/lib/format/money";
import type { Failure } from "@/app/(clinic)/clinic/result";
import { Icon } from "@/app/(clinic)/_ui/icons";
import { Avatar, Refusal } from "@/app/(clinic)/_ui/parts";
import { outline, primary } from "../_ui/look";
import { kioskArriveAction, kioskTimeAction, kioskVisitsAction, kioskWalkInAction } from "../actions";

type Visit = Extract<Awaited<ReturnType<typeof kioskVisitsAction>>, { ok: true }>["data"][number];
type Step = "welcome" | "phone" | "visits" | "service" | "employee" | "time" | "details" | "done";
const BLANK = { firstName: "", lastName: "", email: "" };
const IDLE_SECONDS = 90;

const big = "min-h-14 text-lg";
const tile = "flex min-h-16 w-full items-center gap-4 rounded-xl border border-rule bg-surface px-5 py-3 text-left hover:border-accent";

/** Check-in and walk-ins, on a screen anybody in the room may touch. It forgets everything after a minute and a half alone. */
export function Kiosk({ catalogue, brand, logo }: { catalogue: KioskCatalogue; brand: string; logo: string | null }) {
  const t = useTranslations();
  const { look } = catalogue;
  const [step, setStep] = useState<Step>("welcome");
  const [phone, setPhone] = useState("");
  const [visits, setVisits] = useState<Visit[]>([]);
  const [serviceId, setServiceId] = useState("");
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [next, setNext] = useState<{ minute: number; employee: string } | null>(null);
  const [as, setAs] = useState<"book" | "waitlist">("waitlist");
  const [person, setPerson] = useState(BLANK);
  const [done, setDone] = useState<{ title: string; hint: string } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const top = useRef<HTMLHeadingElement>(null);

  const go = (to: Step) => { setFailure(null); setStep(to); };
  const reset = () => { setStep("welcome"); setPhone(""); setVisits([]); setServiceId(""); setEmployeeId(null); setNext(null); setPerson(BLANK); setDone(null); setFailure(null); };
  useEffect(() => { if (step !== "welcome") top.current?.focus(); window.scrollTo({ top: 0 }); }, [step]);
  // Whoever walked away mid-way leaves nothing on the screen for the next person.
  useEffect(() => {
    if (step === "welcome") return;
    const wait = (step === "done" ? 12 : IDLE_SECONDS) * 1000;
    let timer = setTimeout(reset, wait);
    const again = () => { clearTimeout(timer); timer = setTimeout(reset, wait); };
    const events = ["pointerdown", "keydown"] as const;
    for (const e of events) window.addEventListener(e, again);
    return () => { clearTimeout(timer); for (const e of events) window.removeEventListener(e, again); };
  }, [step]);

  const service = catalogue.services.find((s) => s.id === serviceId);
  const able = catalogue.employees.filter((e) => service?.employeeIds.includes(e.id));
  const categories = [...new Set(catalogue.services.map((s) => s.category))];
  const pictureOf = (name: string) => catalogue.services.find((s) => s.category === name)?.picture;
  const mayWalkIn = look.walkIns !== "off" && catalogue.services.length > 0;

  const lookUp = () => start(async () => {
    const found = await kioskVisitsAction(phone);
    if (!found.ok) return setFailure(found);
    setVisits(found.data);
    go(found.data.length > 0 || !mayWalkIn ? "visits" : "service");
  });
  const checkIn = (visit: Visit) => start(async () => {
    const r = await kioskArriveAction(visit.id, phone);
    if (!r.ok) return setFailure(r);
    setDone({ title: t("clinic.kiosk.welcomeName", { name: visit.firstName }), hint: t("clinic.kiosk.checkedIn") });
    go("done");
  });
  const findTime = (who: string | null, wanted = serviceId) => start(async () => {
    setServiceId(wanted);
    setEmployeeId(who);
    if (look.walkIns === "waitlist") { setAs("waitlist"); return go("details"); }
    const r = await kioskTimeAction({ serviceId: wanted, employeeId: who });
    if (!r.ok) return setFailure(r);
    setNext(r.data);
    go("time");
  });
  const send = () => start(async () => {
    const r = await kioskWalkInAction({ ...person, email: person.email || null, phone, serviceId, employeeId, as });
    if (!r.ok) return setFailure(r);
    setDone({
      title: t("clinic.kiosk.thanks", { name: person.firstName }),
      hint: r.data.as === "book" ? t("clinic.kiosk.booked", { time: formatClock(r.data.minute ?? 0), name: r.data.employee ?? "" }) : t("clinic.kiosk.waiting"),
    });
    go("done");
  });

  const heading = (title: string, hint?: string) => (
    <div className="mb-6"><h1 ref={top} tabIndex={-1} className="text-3xl leading-tight font-semibold text-balance outline-none">{title}</h1>{hint && <p className="mt-2 text-lg text-muted">{hint}</p>}</div>
  );
  const page = (body: ReactNode, back?: Step) => (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-6 pt-8 pb-10">
      <div className="mb-8 flex items-center justify-between">
        {back ? <button type="button" className={`${outline} min-h-12`} onClick={() => go(back)}><Icon name="left" size={20} /> {t("common.back")}</button> : <span />}
        <button type="button" className="inline-flex min-h-12 items-center rounded-md px-3 font-medium text-muted" onClick={reset}>{t("clinic.kiosk.startOver")}</button>
      </div>
      {body}
      <div className="mt-4"><Refusal failure={failure} /></div>
    </div>
  );

  if (step === "welcome") {
    return (
      <button type="button" onClick={() => go("phone")} className="relative flex flex-1 flex-col items-center justify-center gap-6 p-8 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
        {catalogue.background && <img src={`/book/image/${catalogue.background}`} alt="" className="absolute inset-0 h-full w-full object-cover" />}
        <span className={`relative flex max-w-xl flex-col items-center gap-6 rounded-3xl p-10 ${catalogue.background ? "bg-surface" : ""}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
          {logo && <img src={logo} alt="" className="h-24 max-w-64 object-contain" />}
          <span className="text-4xl leading-tight font-semibold text-balance sm:text-5xl">{look.welcome ?? t("clinic.kiosk.welcome", { clinic: brand })}</span>
          <span className={`${primary} min-h-16 px-10 text-xl`}>{t("clinic.kiosk.checkIn")}</span>
        </span>
      </button>
    );
  }
  if (step === "done") {
    return (
      <div className="m-auto max-w-xl p-8 text-center" role="status">
        <span className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-(--button) text-(--button-ink)"><Icon name="check" size={44} /></span>
        <h1 ref={top} tabIndex={-1} className="text-4xl font-semibold text-balance outline-none">{done?.title}</h1>
        <p className="mt-3 text-xl text-muted">{done?.hint}</p>
        <button type="button" className={`${outline} ${big} mt-8`} onClick={reset}>{t("clinic.kiosk.finish")}</button>
      </div>
    );
  }
  if (step === "phone") {
    return page(
      <form onSubmit={(e) => { e.preventDefault(); lookUp(); }}>
        {heading(t("clinic.kiosk.yourPhone"), t("clinic.kiosk.yourPhoneHint"))}
        <input type="tel" inputMode="tel" value={phone} maxLength={40} autoComplete="off" aria-label={t("clinic.client.phone")} onChange={(e) => setPhone(e.target.value)} className={`tabular text-2xl ${inputClass} min-h-16`} />
        <button className={`${primary} ${big} mt-4 w-full`} disabled={busy || phone.trim().length < 6}>{t("clinic.public.next")}</button>
      </form>,
    );
  }
  if (step === "visits") {
    return page(
      <>
        {heading(visits.length ? t("clinic.kiosk.hello", { name: visits[0].firstName }) : t("clinic.kiosk.noVisit"), visits.length ? t("clinic.kiosk.yourVisits") : t("clinic.kiosk.askDesk"))}
        <ul className="flex flex-col gap-3">
          {visits.map((v) => (
            <li key={v.id} className={`${tile} justify-between`}>
              <span><span className="tabular block text-xl font-semibold">{v.time}</span><span className="text-muted">{v.services}</span></span>
              {v.here ? <span className="font-medium text-muted">{t("clinic.status.checked_in")}</span> : <button type="button" className={`${primary} ${big}`} disabled={busy} onClick={() => checkIn(v)}>{t("clinic.kiosk.imHere")}</button>}
            </li>
          ))}
        </ul>
        {mayWalkIn && <button type="button" className={`${outline} ${big} mt-6 w-full`} onClick={() => go("service")}>{t("clinic.kiosk.somethingElse")}</button>}
      </>,
      "phone",
    );
  }
  if (step === "service") {
    return page(
      <>
        {heading(t("clinic.kiosk.whatFor"))}
        {categories.map((c) => (
          <section key={c} className="mb-6">
            <h2 className="mb-2 flex items-center gap-3 text-xl font-semibold">
              {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
              {pictureOf(c) && <img src={`/book/image/${pictureOf(c)}`} alt="" className="h-14 w-14 rounded-lg object-cover" />}{c}
            </h2>
            <ul className="flex flex-col gap-2">
              {catalogue.services.filter((s) => s.category === c).map((s) => (
                <li key={s.id}>
                  <button type="button" className={`${tile} justify-between`} disabled={busy} onClick={() => { if (!look.chooseEmployee || s.employeeIds.length < 2) return findTime(null, s.id); setServiceId(s.id); go("employee"); }}>
                    <span><span className="block text-lg font-semibold">{s.name}</span>{s.description && <span className="block text-sm text-muted">{s.description}</span>}</span>
                    <span className="tabular shrink-0 text-right text-sm text-muted">{t("clinic.minutes", { n: s.minutes })}{s.price != null && <span className="block font-medium text-foreground">{formatMoney(s.price)}</span>}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </>,
      visits.length ? "visits" : "phone",
    );
  }
  if (step === "employee") {
    return page(
      <>
        {heading(t("clinic.kiosk.withWhom"))}
        <ul className="flex flex-col gap-2">
          <li><button type="button" className={`${tile} text-lg font-semibold`} disabled={busy} onClick={() => findTime(null)}>{t("clinic.kiosk.anyone")}</button></li>
          {able.map((e) => (
            <li key={e.id}>
              <button type="button" className={tile} disabled={busy} onClick={() => findTime(e.id)}>
                {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
                {e.photo ? <img src={`/book/image/${e.photo}`} alt="" className="h-14 w-14 rounded-full object-cover" /> : <Avatar name={e.name} size="lg" />}
                <span><span className="block text-lg font-semibold">{e.name}</span>{e.title && <span className="text-muted">{e.title}</span>}</span>
              </button>
            </li>
          ))}
        </ul>
      </>,
      "service",
    );
  }
  if (step === "time") {
    return page(
      <>
        {heading(next ? t("clinic.kiosk.nextTime", { time: formatClock(next.minute) }) : t("clinic.kiosk.noTime"), next ? t("clinic.public.with", { name: next.employee }) : undefined)}
        <div className="flex flex-col gap-3">
          {next && <button type="button" className={`${primary} ${big}`} onClick={() => { setAs("book"); go("details"); }}>{t("clinic.kiosk.takeIt")}</button>}
          <button type="button" className={`${outline} ${big}`} onClick={() => { setAs("waitlist"); go("details"); }}>{t("clinic.kiosk.joinList")}</button>
        </div>
      </>,
      look.chooseEmployee && able.length > 1 ? "employee" : "service",
    );
  }
  return page(
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); send(); }}>
      {heading(t("clinic.kiosk.aboutYou"), service?.name)}
      <Field label={t("clinic.client.firstName")} required><input value={person.firstName} required maxLength={120} autoComplete="off" onChange={(e) => setPerson({ ...person, firstName: e.target.value })} className={`${inputClass} min-h-14 text-lg`} /></Field>
      <Field label={t("clinic.client.lastName")}><input value={person.lastName} maxLength={120} autoComplete="off" onChange={(e) => setPerson({ ...person, lastName: e.target.value })} className={`${inputClass} min-h-14 text-lg`} /></Field>
      {look.email !== "no" && <Field label={t("clinic.client.email")} required={look.email === "require"}><input type="email" value={person.email} required={look.email === "require"} maxLength={200} autoComplete="off" onChange={(e) => setPerson({ ...person, email: e.target.value })} className={`${inputClass} min-h-14 text-lg`} /></Field>}
      <button className={`${primary} ${big} mt-2`} disabled={busy || !person.firstName.trim()}>{t(as === "book" ? "clinic.kiosk.confirm" : "clinic.kiosk.joinList")}</button>
    </form>,
    look.walkIns === "book" ? "time" : "service",
  );
}
