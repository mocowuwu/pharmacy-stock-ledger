"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { formatMoney } from "@/lib/format/money";
import { searchSellableAction } from "../actions";
import { ClientPicker } from "../../_ui/ClientPicker";
import { Combo } from "../../_ui/Combo";
import { Ask, Check, DayPick, MinutesInput, MoneyInput, RepeatFields, Switch, TimeSelect, usualRepeat } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Refusal } from "../../_ui/parts";
import { plain } from "../../_ui/styles";
import { duration } from "../../_ui/time";
import { EmployeeSelect, serviceChoices, TypeSelect } from "./choices";
import { Chip, ClientHead } from "./ClientHead";
import type { BookingChoices, BookRights } from "./shared";
import { TicketForms, TicketHistory } from "./TicketParts";
import type { BookingForm } from "./useBooking";

const section = "px-4 py-4 sm:px-6";
const band = <div aria-hidden="true" className="h-2.5 bg-band" />;

/** Everything about one appointment, in the order the desk works through it. */
export function AppointmentDetails({ form, choices, rights }: { form: BookingForm; choices: BookingChoices; rights: BookRights }) {
  const t = useTranslations();
  const { ticket, summary } = form;
  const step = choices.settings.slotMinutes;
  const [backbar, setBackbar] = useState(false);
  const [withDeposit, setWithDeposit] = useState(form.deposit != null && form.deposit > 0);
  const [padded, setPadded] = useState(form.before > 0 || form.after > 0);
  const [open, setOpen] = useState<"more" | "history" | null>(form.referrer || form.address || form.meetingUrl ? "more" : null);
  const sold = ticket?.lines.filter((l) => l.kind !== "service" || l.start == null) ?? [];
  const names = [...new Map([...choices.promotions, ...form.promotionIds.map((id) => ({ id, name: t("clinic.promotion.ended") }))].map((p) => [p.id, p])).values()]
    .map((p) => choices.promotions.find((x) => x.id === p.id) ?? p);

  return (
    <div>
      <div className={section}>
        {form.client && summary ? (
          <ClientHead
            client={summary} rights={rights} phone={form.phone} email={form.email} onContact={rights.addClient ? form.setContact : undefined}
            actions={ticket?.closedAt ? null : <button type="button" className="text-sm text-accent hover:underline" onClick={() => form.setClient(null)}>{t("clinic.checkout.changeClient")}</button>}
          />
        ) : (
          <div className="max-w-md"><ClientPicker label={<Ask icon="clients">{t("clinic.book.who")}</Ask>} value={form.client} onChange={form.setClient} canAdd={rights.addClient} /></div>
        )}
      </div>
      {band}
      <div className={section}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
          <DayPick value={form.day} onChange={form.setDay} label={t("clinic.book.when")} />
          {!ticket && <Check checked={form.repeat != null} onChange={(on) => form.setRepeat(on ? usualRepeat(form.day) : null)}>{t("clinic.book.repeats")}</Check>}
          {ticket?.recurring && <span className="inline-flex items-center gap-1 text-sm text-muted"><Icon name="repeat" size={15} /> {t("clinic.ticket.recurring")}</span>}
          <label className="flex items-center gap-2 text-sm text-muted sm:ml-auto">
            <Icon name="tag" size={17} className="text-foreground" /> <span className="whitespace-nowrap">{t("clinic.book.type")}</span>
            <TypeSelect value={form.type} onChange={form.setType} types={choices.settings.appointmentTypes} className={`${inputBase} max-w-40 text-foreground`} />
          </label>
        </div>
        {form.repeat && <div className="mt-2"><RepeatFields value={form.repeat} onChange={form.setRepeat} day={form.day} /></div>}
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1">
          <div className="w-full sm:w-80">
            <Combo
              grey label={t("clinic.checkout.search")} placeholder={t(!ticket && rights.checkout ? "clinic.book.searchAll" : "clinic.book.searchService")}
              options={serviceChoices(choices)}
              find={!ticket && rights.checkout ? async (text) => {
                const r = await searchSellableAction(text, choices.clinicId);
                if (!r.ok) return [];
                return [
                  ...r.data.packages.map((p) => ({ id: `package:${p.id}:${p.price}`, name: p.name, group: t("clinic.nav.packages"), end: formatMoney(p.price) })),
                  ...r.data.products.map((p) => ({ id: `product:${p.id}:${p.price}`, name: p.name, note: [p.brand, t("clinic.checkout.stock", { n: p.stock })].filter(Boolean).join(" · "), group: t("clinic.nav.products"), end: formatMoney(p.price), disabled: p.stock <= 0 && !p.oversell })),
                ];
              } : undefined}
              onPick={(c) => {
                const [kind, id, price] = c.id.split(":");
                if (kind === "product" || kind === "package") form.setExtras([...form.extras, { key: Math.random(), kind, id, name: c.name, price: Number(price), qty: 1 }]);
                else form.add(c.id);
              }}
            />
          </div>
          <Switch on={backbar} onChange={setBackbar}>{t("clinic.book.backbar")}</Switch>
        </div>
        {withDeposit ? (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Field label={t("clinic.book.deposit")}><MoneyInput value={form.deposit} label={t("clinic.book.deposit")} onChange={form.setDeposit} className="w-40" /></Field>
            <button type="button" className={plain} onClick={() => { setWithDeposit(false); form.setDeposit(null); }}>{t("clinic.book.usualDeposit")}</button>
          </div>
        ) : (
          <button type="button" className={`${plain} mt-1`} onClick={() => setWithDeposit(true)}><Icon name="money" size={16} /> {t("clinic.book.addDeposit")}</button>
        )}

        <Lines>
          <Heads first={t("clinic.nav.services")} />
          {form.lines.map((line) => {
            const service = choices.services.find((s) => s.id === line.serviceId);
            const last = form.last[line.serviceId];
            return (
              <LineRow
                key={line.key} name={service?.name ?? ""} remove={() => form.remove(line.key)} removeLabel={t("clinic.book.removeService")}
                qty={<input type="number" inputMode="numeric" min={1} max={99} value={line.qty} aria-label={t("common.quantity")} className={`tabular w-20 ${inputBase}`} onChange={(e) => form.set(line.key, { qty: Math.max(1, Math.min(99, Math.trunc(Number(e.target.value) || 1))) })} />}
                price={
                  <>
                    <MoneyInput value={form.priceOf(line)} label={t("clinic.book.price")} disabled={!rights.price} onChange={(price) => form.set(line.key, { price })} />
                    {last != null && last !== form.priceOf(line) && <button type="button" className="mt-1 min-h-11 text-left text-xs text-accent hover:underline pointer-fine:min-h-0" onClick={() => form.set(line.key, { price: last })}>{t("clinic.book.lastPrice", { amount: formatMoney(last) })}</button>}
                  </>
                }
              >
                <div className="grid max-w-md grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-sm sm:pl-6">
                  <span className="flex items-center gap-1.5"><Icon name="time" size={18} /> {t("clinic.book.at")}</span>
                  <span className="flex flex-wrap items-center gap-2">
                    <TimeSelect value={line.start} step={step} to={1440 - step} label={t("clinic.book.at")} className="w-28" onChange={(m) => form.set(line.key, { start: m })} />
                    {t("clinic.book.for")} <MinutesInput value={line.minutes} label={t("clinic.book.minutes")} className="w-20" onChange={(m) => form.set(line.key, { minutes: m })} /> {t("clinic.book.minutesWord")}
                  </span>
                  <span className="flex items-center gap-1.5"><Icon name="employees" size={18} /> {t("clinic.book.with")}</span>
                  <EmployeeSelect choices={choices} serviceId={line.serviceId} value={line.employeeId} onChange={(id) => form.setPerson(line.key, id)} />
                  {choices.resources.length > 0 && (
                    <>
                      <span className="flex items-center gap-1.5"><Icon name="resources" size={18} /> {t("clinic.book.roomShort")}</span>
                      <select value={line.resourceId ?? ""} aria-label={t("clinic.book.room")} onChange={(e) => form.set(line.key, { resourceId: e.target.value || null })} className={inputClass}>
                        <option value="">{t("clinic.book.roomAuto")}</option>
                        {choices.resources.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                    </>
                  )}
                </div>
                {backbar && (
                  <p className="mt-2 text-sm text-muted sm:pl-6">
                    {service?.supplies.length ? service.supplies.map((s) => `${s.name} × ${s.qty * line.qty}`).join(", ") : t("clinic.book.noBackbar")}
                  </p>
                )}
              </LineRow>
            );
          })}
          {form.lines.length === 0 && <p className="py-5 text-sm text-muted italic">{t("clinic.book.noServices")}</p>}
          {(form.extras.length > 0 || sold.length > 0) && <Heads first={t("clinic.book.alsoSold")} />}
          {form.extras.map((e) => (
            <LineRow
              key={e.key} name={e.name} remove={() => form.setExtras(form.extras.filter((x) => x.key !== e.key))} removeLabel={t("clinic.checkout.remove", { name: e.name })}
              qty={<input type="number" inputMode="numeric" min={1} max={999} value={e.qty} aria-label={`${t("common.quantity")}: ${e.name}`} className={`tabular w-20 ${inputBase}`} onChange={(x) => form.setExtras(form.extras.map((o) => (o.key === e.key ? { ...o, qty: Math.max(1, Math.min(999, Math.trunc(Number(x.target.value) || 1))) } : o)))} />}
              price={<span className="tabular text-sm">{formatMoney(e.price)}</span>}
            />
          ))}
          {sold.map((l) => <LineRow key={l.id} name={l.name} qty={<span className="tabular text-sm">{l.qty}</span>} price={<span className="tabular text-sm">{formatMoney(l.unitPrice)}</span>} />)}
          <p className="tabular flex justify-end gap-6 py-2.5 text-sm"><span className="text-muted">{duration(form.lines.reduce((s, l) => s + l.minutes, 0))}</span><span className="font-medium">{formatMoney(form.total + sold.reduce((s, l) => s + l.qty * l.unitPrice - l.discount, 0))}</span></p>
        </Lines>

        <Check checked={padded} onChange={(on) => { setPadded(on); if (!on) { form.setBefore(0); form.setAfter(0); } }}>{t("clinic.book.blockAround")}</Check>
        {padded && (
          <div className="mb-3 flex flex-wrap gap-4 pl-7">
            <Field label={t("clinic.book.before")}><MinutesInput value={form.before} max={240} label={t("clinic.book.before")} className="w-24" onChange={form.setBefore} /></Field>
            <Field label={t("clinic.book.after")}><MinutesInput value={form.after} max={240} label={t("clinic.book.after")} className="w-24" onChange={form.setAfter} /></Field>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 border-t border-rule pt-1 text-sm">
          <span>{t("clinic.nav.promotions")}:</span>
          {names.length === 0 && <span className="text-faint italic">{t("clinic.book.noPromotions")}</span>}
          {names.map((p) => (
            <Check
              key={p.id} checked={form.promotionIds.includes(p.id)} disabled={!rights.checkout}
              onChange={(on) => form.setPromotionIds(on ? [...form.promotionIds, p.id] : form.promotionIds.filter((id) => id !== p.id))}
            >
              {p.name}
            </Check>
          ))}
          {rights.manage && <Link href="/clinic/promotions" target="_blank" className={plain}>{t("clinic.book.toPromotions")} <Icon name="external" size={15} /></Link>}
        </div>
      </div>
      {band}
      <div className={section}>
        <Ask icon="note">{t("clinic.book.notes")}</Ask>
        <textarea rows={3} maxLength={2000} value={form.notes} aria-label={t("clinic.book.notes")} placeholder={t("clinic.book.notesHint")} onChange={(e) => form.setNotes(e.target.value)} className={`mt-2 ${inputClass}`} />
      </div>
      {band}
      <div className={`${section} flex flex-col gap-3`}>
        {ticket && <TicketForms ticket={ticket} />}
        <div className="flex flex-wrap gap-2">
          <Chip open={open === "more"} onToggle={() => setOpen(open === "more" ? null : "more")}>{t("clinic.book.extra")}</Chip>
          {ticket && <Chip open={open === "history"} onToggle={() => setOpen(open === "history" ? null : "history")}>{t("clinic.ticket.history")}</Chip>}
        </div>
        {open === "history" && ticket && <TicketHistory log={ticket.log} />}
        {open === "more" && (
          <div className="grid gap-3 sm:grid-cols-2">
            {ticket && choices.clinics.length > 0 && (
              <Field label={t("clinic.branch.one")} hint={t("clinic.book.moveClinic")}>
                <select value={choices.clinicId} disabled={form.busy} onChange={(e) => form.moveClinic(e.target.value)} className={inputClass}>{choices.clinics.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              </Field>
            )}
            <ClientPicker label={t("clinic.book.referredBy")} value={form.referrer} onChange={form.setReferrer} canAdd={false} />
            <Field label={t("clinic.book.address")} hint={t("clinic.book.addressHint")}><input value={form.address} maxLength={500} onChange={(e) => form.setAddress(e.target.value)} className={inputClass} /></Field>
            <Field label={t("clinic.book.meeting")} hint={t("clinic.book.meetingHint")}><input type="url" value={form.meetingUrl} maxLength={500} placeholder="https://" onChange={(e) => form.setMeetingUrl(e.target.value)} className={inputClass} /></Field>
          </div>
        )}
        <Refusal failure={form.failure} />
      </div>
    </div>
  );
}

const columns = "sm:grid sm:grid-cols-[1fr_6.5rem_10.5rem]";
const Lines = ({ children }: { children: ReactNode }) => <div className="mt-3 border-y border-rule">{children}</div>;

function Heads({ first }: { first: string }) {
  const t = useTranslations();
  return (
    <div className={`${columns} text-sm text-muted`}>
      <span className="py-2">{first}</span>
      <span className="border-l border-rule px-3 py-2 max-sm:hidden">{t("common.quantity")}</span>
      <span className="border-l border-rule px-3 py-2 max-sm:hidden">{t("clinic.book.price")}</span>
    </div>
  );
}

function LineRow({ name, qty, price, children, remove, removeLabel }: { name: string; qty: ReactNode; price: ReactNode; children?: ReactNode; remove?: () => void; removeLabel?: string }) {
  const t = useTranslations();
  return (
    <div className={columns}>
      <div className="min-w-0 pb-3 sm:pr-3">
        <p className="flex min-h-9 items-center gap-1.5 text-accent">
          {remove && <button type="button" aria-label={removeLabel} title={removeLabel} onClick={remove} className="-ml-1.5 flex h-11 w-7 shrink-0 items-center justify-center pointer-fine:h-7"><Icon name="close" size={16} /></button>}
          <span className="min-w-0">{name}</span>
        </p>
        {children}
      </div>
      <div className="flex items-center gap-3 border-rule pb-2 text-sm max-sm:pt-1 sm:block sm:border-l sm:px-3 sm:pt-1"><span className="w-24 text-muted sm:hidden">{t("common.quantity")}</span>{qty}</div>
      <div className="flex flex-wrap items-center gap-3 border-rule pb-3 text-sm sm:block sm:border-l sm:pt-1 sm:pl-3"><span className="w-24 text-muted sm:hidden">{t("clinic.book.price")}</span><div className="min-w-0 flex-1">{price}</div></div>
    </div>
  );
}
