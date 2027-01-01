"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { TipInput } from "@/lib/clinic/checkout";
import { CONFIRMATIONS, REAL_TENDERS, type Confirmation } from "@/lib/clinic/enums";
import type { ClinicOptions } from "@/lib/clinic/options";
import type { BookingChoices, TicketDetail } from "@/lib/dal/clinic/book";
import { formatMoney } from "@/lib/format/money";
import { correctClosedAction } from "../../actions";
import type { Failure } from "../../result";
import { MoneyInput, TimeSelect } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { lineName } from "../../../_ui/line-name";
import { Dialog, Refusal } from "../../../_ui/parts";
import { iconButton, outline, plain, primary } from "../../../_ui/styles";
import { tenderLabel } from "../../../_ui/tender";

const isReal = (tender: string) => (REAL_TENDERS as readonly string[]).includes(tender);

/** Puts right what may still change after payment: when, who, the tip, how it was paid. */
export function CorrectTicket({ ticket, choices, types }: { ticket: TicketDetail; choices: BookingChoices; types: ClinicOptions["payments"]["types"] }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={outline} onClick={() => setOpen(true)}>{t("clinic.correct.open")}</button>
      {open && <CorrectDialog ticket={ticket} choices={choices} types={types} onClose={() => setOpen(false)} />}
    </>
  );
}

function CorrectDialog({ ticket, choices, types, onClose }: { ticket: TicketDetail; choices: BookingChoices; types: ClinicOptions["payments"]["types"]; onClose: () => void }) {
  const t = useTranslations();
  const services = ticket.lines.filter((l) => l.kind === "service");
  const credited = ticket.lines.filter((l) => l.kind !== "gift_card" && l.kind !== "credit");
  const [day, setDay] = useState(ticket.day ?? "");
  const [start, setStart] = useState(ticket.start ?? 540);
  const [type, setType] = useState(ticket.appointmentType ?? "");
  const [confirmation, setConfirmation] = useState<Confirmation>(ticket.confirmation);
  const [people, setPeople] = useState<Record<string, string>>(() => Object.fromEntries(credited.map((l) => [l.id, l.employeeId ?? ""])));
  const [tips, setTips] = useState<TipInput[]>(() => ticket.tips.map(({ employeeId, amount, kind }) => ({ employeeId, amount, kind })));
  // What came in each way, corrections already made included.
  const ways = [...ticket.payments.filter((p) => isReal(p.tender)).reduce((map, p) => {
    const key = `${p.tender}|${p.tenderName ?? ""}`;
    const way = map.get(key) ?? { tender: p.tender, tenderName: p.tenderName, amount: 0 };
    way.amount += p.amount;
    return map.set(key, way);
  }, new Map<string, { tender: TicketDetail["payments"][number]["tender"]; tenderName: string | null; amount: number }>()).values()].filter((w) => w.amount > 0);
  const [from, setFrom] = useState(-1);
  const [to, setTo] = useState(0);
  const [amount, setAmount] = useState<number | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, run] = useTransition();
  const settled = ticket.tips.some((x) => x.settledAt);
  const held = (list: ReadonlyArray<{ kind: string; amount: number }>) => list.filter((x) => x.kind === "withheld").reduce((s, x) => s + x.amount, 0);
  const tipsOff = held(tips) !== held(ticket.tips);

  const save = () =>
    run(async () => {
      const result = await correctClosedAction({
        ticketId: ticket.id, day: day || null, startMinute: day ? start : null, appointmentType: type || null, confirmation,
        employees: credited.filter((l) => people[l.id] && people[l.id] !== l.employeeId).map((l) => ({ lineId: l.id, employeeId: people[l.id] })),
        tips: settled ? undefined : tips.filter((x) => x.amount > 0),
        swap: from < 0 ? null : { from: ways[from], to: { tender: types[to].tender, tenderName: types[to].name }, amount: amount ?? ways[from].amount },
      });
      if (result.ok) onClose();
      else setFailure(result);
    });

  return (
    <Dialog
      title={t("clinic.correct.title", { number: ticket.number })} onClose={onClose} wide
      headerAction={<button type="button" className={primary} disabled={busy || tipsOff} onClick={save}>{t("common.save")}</button>}
    >
      <div className="flex flex-col gap-5 px-4 py-4 sm:px-5">
        <p className="text-sm text-muted">{t("clinic.correct.hint")}</p>
        {ticket.day && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("common.date")}><input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={inputClass} /></Field>
            <Field label={t("clinic.correct.start")}><TimeSelect value={start} step={5} label={t("clinic.correct.start")} onChange={setStart} /></Field>
            <Field label={t("clinic.book.type")}>
              <select value={type} onChange={(e) => setType(e.target.value)} className={inputClass}>
                <option value="">–</option>
                {[...new Set([...choices.settings.appointmentTypes, ...(ticket.appointmentType ? [ticket.appointmentType] : [])])].map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </Field>
            <Field label={t("clinic.ticket.confirmed")}>
              <select value={confirmation} onChange={(e) => setConfirmation(e.target.value as Confirmation)} className={inputClass}>
                {CONFIRMATIONS.map((c) => <option key={c} value={c}>{t(`clinic.confirmation.${c}`)}</option>)}
              </select>
            </Field>
          </div>
        )}
        {credited.length > 0 && (
          <section>
            <h3 className="mb-2 text-[0.9375rem] text-accent">{t("clinic.correct.who")}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {credited.map((l) => (
                <Field key={l.id} label={lineName(t, l)}>
                  <select value={people[l.id]} onChange={(e) => setPeople({ ...people, [l.id]: e.target.value })} className={inputClass}>
                    {!choices.employees.some((e) => e.id === l.employeeId) && <option value={l.employeeId ?? ""}>{l.employee ?? "–"}</option>}
                    {choices.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                  </select>
                </Field>
              ))}
            </div>
          </section>
        )}
        <section>
          <h3 className="mb-1 text-[0.9375rem] text-accent">{t("clinic.checkout.tips")}</h3>
          {settled ? <p className="text-sm text-muted">{t("clinic.correct.tipsSettled")}</p> : (
            <>
              <ul className="flex flex-col gap-2">
                {tips.map((x, i) => (
                  <li key={i} className="grid grid-cols-[1fr_7rem_auto] items-center gap-2 sm:grid-cols-[1fr_9rem_10rem_auto]">
                    <select value={x.employeeId} aria-label={t("clinic.book.with")} onChange={(e) => setTips(tips.map((y, j) => (j === i ? { ...y, employeeId: e.target.value } : y)))} className={inputClass}>
                      {!choices.employees.some((e) => e.id === x.employeeId) && <option value={x.employeeId}>{ticket.tips.find((y) => y.employeeId === x.employeeId)?.employee ?? "–"}</option>}
                      {choices.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                    </select>
                    <MoneyInput value={x.amount || null} label={t("clinic.checkout.amount")} onChange={(v) => setTips(tips.map((y, j) => (j === i ? { ...y, amount: v ?? 0 } : y)))} />
                    <button type="button" className={`${iconButton} sm:order-last`} aria-label={t("clinic.checkout.removeTip")} onClick={() => setTips(tips.filter((_, j) => j !== i))}><Icon name="trash" size={18} /></button>
                    <select value={x.kind} aria-label={t("clinic.checkout.tipHow")} onChange={(e) => setTips(tips.map((y, j) => (j === i ? { ...y, kind: e.target.value as TipInput["kind"] } : y)))} className={`col-span-2 sm:col-span-1 ${inputClass}`}>
                      <option value="withheld">{t("clinic.checkout.tipWithheld")}</option>
                      <option value="direct">{t("clinic.checkout.tipDirect")}</option>
                    </select>
                  </li>
                ))}
              </ul>
              {choices.employees.length > 0 && <button type="button" className={`${plain} -ml-2`} onClick={() => setTips([...tips, { employeeId: services[0]?.employeeId ?? choices.employees[0].id, amount: 0, kind: held(ticket.tips) > 0 ? "withheld" : "direct" }])}><Icon name="plus" size={18} /> {t("clinic.correct.addTip")}</button>}
              {tipsOff && <p role="alert" className="text-sm text-critical">{t("clinic.errors.tip_total", { total: held(ticket.tips) })}</p>}
            </>
          )}
        </section>
        {ways.length > 0 && (
          <section>
            <h3 className="mb-2 text-[0.9375rem] text-accent">{t("clinic.correct.payment")}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label={t("clinic.correct.from")}>
                <select value={from} onChange={(e) => { setFrom(Number(e.target.value)); setAmount(null); }} className={inputClass}>
                  <option value={-1}>{t("clinic.correct.noSwap")}</option>
                  {ways.map((w, i) => <option key={`${w.tender}-${w.tenderName}`} value={i}>{tenderLabel(t, w.tender, w.tenderName)} ({formatMoney(w.amount)})</option>)}
                </select>
              </Field>
              {from >= 0 && (
                <>
                  <Field label={t("clinic.correct.to")}>
                    <select value={to} onChange={(e) => setTo(Number(e.target.value))} className={inputClass}>
                      {types.map((x, i) => <option key={`${x.tender}-${x.name}`} value={i}>{tenderLabel(t, x.tender, x.name)}</option>)}
                    </select>
                  </Field>
                  <Field label={t("clinic.checkout.amount")}><MoneyInput value={amount ?? ways[from].amount} label={t("clinic.checkout.amount")} onChange={setAmount} /></Field>
                </>
              )}
            </div>
          </section>
        )}
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
