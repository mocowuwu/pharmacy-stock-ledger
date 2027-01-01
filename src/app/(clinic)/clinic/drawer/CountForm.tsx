"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import type { DrawerMoney } from "@/lib/clinic/drawer";
import type { Tender } from "@/lib/clinic/enums";
import { formatDateTime, today } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { countDrawerAction, drawerForAction } from "../actions";
import type { Failure } from "../result";
import { MoneyInput, Radios, TimeSelect } from "../../_ui/fields";
import { Panel, Refusal, SaveBar } from "../../_ui/parts";
import { neutral, primary } from "../../_ui/styles";
import { tenderLabel } from "../../_ui/tender";
import { going } from "../../_ui/trail";
import { Difference } from "./Lists";

type Now = { from: Date; to: Date; starting: number; money: DrawerMoney; expected: number };

/** Every note and coin counted, against what the tickets say should be there. */
export function CountForm({ now: initial, denominations, by }: { now: Now; denominations: number[]; by: string }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const router = useRouter();
  const [now, setNow] = useState(initial);
  const [custom, setCustom] = useState<{ day: string; fromMinute: number; toMinute: number } | null>(null);
  const [starting, setStarting] = useState<number | null>(null);
  const [pieces, setPieces] = useState<Record<string, number>>({});
  const [comment, setComment] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const begin = starting ?? now.starting;
  const expected = now.expected - now.starting + begin;
  const counted = Object.entries(pieces).reduce((sum, [value, n]) => sum + Number(value) * n, 0);
  const look = (span: typeof custom) => {
    setCustom(span);
    start(async () => {
      const r = await drawerForAction(span);
      if (r.ok) { setNow(r.data); setFailure(null); } else setFailure(r);
    });
  };
  const leave = () => { going("/clinic/drawer"); router.push("/clinic/drawer"); };
  const save = () =>
    start(async () => {
      const r = await countDrawerAction({ pieces, starting, span: custom, comment });
      if (r.ok) leave();
      else setFailure(r);
    });
  const line = (label: string, amount: number, strong = false) => (
    <div className={`flex justify-between gap-3 py-1 ${strong ? "border-t border-rule pt-2 font-medium" : ""}`}><dt className={strong ? "" : "text-muted"}>{label}</dt><dd className="tabular">{amount < 0 ? "−" : ""}{formatMoney(Math.abs(amount))}</dd></div>
  );
  return (
    <>
      <Panel title={t("clinic.drawer.period")}>
        <div className="flex flex-col gap-3 px-5 pt-1 pb-5">
          <Radios
            inline label={t("clinic.drawer.period")} value={custom ? "own" : "last"}
            options={[{ value: "last", label: t("clinic.drawer.sinceLast") }, { value: "own", label: t("clinic.drawer.customTime") }]}
            onChange={(v) => look(v === "own" ? { day: today(), fromMinute: 480, toMinute: 1260 } : null)}
          />
          {custom && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="max-sm:col-span-2"><Field label={t("common.date")}><input type="date" max={today()} value={custom.day} onChange={(e) => e.target.value && look({ ...custom, day: e.target.value })} className={inputClass} /></Field></div>
              <Field label={t("clinic.drawer.from")}><TimeSelect value={custom.fromMinute} label={t("clinic.drawer.from")} step={30} onChange={(fromMinute) => look({ ...custom, fromMinute })} /></Field>
              <Field label={t("clinic.drawer.to")}><TimeSelect value={custom.toMinute} label={t("clinic.drawer.to")} step={30} onChange={(toMinute) => look({ ...custom, toMinute })} /></Field>
            </div>
          )}
          <p className="tabular text-sm text-muted">{by} · {formatDateTime(now.from, locale)} – {formatDateTime(now.to, locale)}</p>
        </div>
      </Panel>
      <div className="grid grid-cols-1 items-start gap-5 sm:grid-cols-2">
        <Panel title={t("clinic.drawer.howMany")}>
          <ul className="flex flex-col gap-1.5 px-5 pt-1 pb-5">
            {denominations.map((d) => (
              <li key={d} className="grid grid-cols-[5.5rem_5rem_1fr] items-center gap-2.5 text-sm">
                <label htmlFor={`piece-${d}`} className="tabular">{formatMoney(d)}</label>
                <input
                  id={`piece-${d}`} type="number" min={0} inputMode="numeric" value={pieces[d] || ""} placeholder="0" className={`tabular ${inputBase}`}
                  onChange={(e) => setPieces({ ...pieces, [d]: Math.max(0, Math.min(1_000_000, Math.trunc(Number(e.target.value) || 0))) })}
                />
                <span className="tabular text-right text-muted">{pieces[d] ? formatMoney(d * pieces[d]) : ""}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <div className="flex flex-col gap-5">
          <Panel title={t("clinic.drawer.reported")}>
            <div className="flex flex-col gap-3 px-5 pt-1 pb-5">
              <Field label={t("clinic.drawer.starting")}><MoneyInput value={begin} label={t("clinic.drawer.starting")} onChange={setStarting} /></Field>
              <dl className="text-sm">
                {line(t("clinic.drawer.fromTickets"), now.money.tickets)}
                {now.money.pharmacy !== 0 && line(t("clinic.drawer.fromPharmacy"), now.money.pharmacy)}
                {now.money.petty !== 0 && line(t("clinic.drawer.petty"), now.money.petty)}
                {now.money.drops !== 0 && line(t("clinic.drawer.drops"), now.money.drops)}
                {line(t("clinic.drawer.expected"), expected, true)}
                {line(t("clinic.drawer.counted"), counted, true)}
                <div role="status" className="flex justify-between gap-3 py-1 font-medium"><dt>{t("common.status")}</dt><dd><Difference off={counted - expected} /></dd></div>
              </dl>
              <Field label={t("clinic.clock.comment")}><input value={comment} maxLength={300} onChange={(e) => setComment(e.target.value)} className={inputClass} /></Field>
            </div>
          </Panel>
          {now.money.nonCash.length > 0 && (
            <Panel title={t("clinic.drawer.nonCash")}>
              <dl className="px-5 pt-1 pb-4 text-sm">{now.money.nonCash.map((n) => <div key={`${n.tender}-${n.name}`}>{line(tenderLabel(t, n.tender as Tender, n.name), n.amount)}</div>)}</dl>
            </Panel>
          )}
        </div>
      </div>
      <SaveBar>
        {failure && <div className="w-full"><Refusal failure={failure} /></div>}
        <button type="button" className={neutral} onClick={leave}>{t("common.cancel")}</button>
        <button type="button" className={primary} disabled={busy} onClick={save}>{t("clinic.drawer.saveCount")}</button>
      </SaveBar>
    </>
  );
}
