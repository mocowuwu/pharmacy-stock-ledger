"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import { formatMoney } from "@/lib/format/money";
import { ClientPicker } from "../../_ui/ClientPicker";
import { Combo } from "../../_ui/Combo";
import { Ask, TimeSelect } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Dialog, Refusal } from "../../_ui/parts";
import { outline, primary } from "../../_ui/styles";
import { AppointmentDetails } from "./AppointmentDetails";
import { BlockForm } from "./BlockForm";
import { EmployeeSelect, serviceChoices, TypeSelect } from "./choices";
import type { BookingChoices, BookRights, Spot } from "./shared";
import { useBooking, type BookingForm, type BookingSeed } from "./useBooking";

export type { BookingSeed };

/**
 * Booking, in the two sizes the clinic works in: a small window beside the slot
 * asks when, who and what; "Appt Details" opens the rest.
 */
export function BookingDialog({ seed, choices: opened, rights, at, onClose, onSaved }: {
  seed: BookingSeed; choices: BookingChoices; rights: BookRights; at: Spot; onClose: () => void; onSaved: () => void;
}) {
  const t = useTranslations();
  const form = useBooking(seed, opened, rights, onSaved);
  const { choices } = form;
  const [side, setSide] = useState<"appointment" | "block">(seed.open === "block" ? "block" : "appointment");
  const [full, setFull] = useState(form.ticket != null || seed.open === "details");
  const title = form.ticket ? t("clinic.book.editTitle", { number: form.ticket.number }) : t("clinic.book.createTitle");
  if (full) {
    return (
      <Dialog title={title} wide onClose={onClose} headerAction={<SaveButton form={form} />}>
        <AppointmentDetails form={form} choices={choices} rights={rights} />
      </Dialog>
    );
  }
  return (
    <Dialog
      title={title} onClose={onClose} at={at ?? { x: 340, y: 170 }}
      tabs={
        <div role="tablist" className="flex">
          {(["appointment", "block"] as const).map((key) => (
            <button
              key={key} type="button" role="tab" aria-selected={side === key} onClick={() => setSide(key)}
              className={`min-h-11 border-b-2 px-4 text-sm ${side === key ? "border-accent text-accent" : "border-transparent text-foreground"}`}
            >
              {t(`clinic.book.tab.${key}`)}
            </button>
          ))}
        </div>
      }
    >
      {side === "block" ? <BlockForm slot={seed.slot} choices={choices} onSaved={onSaved} /> : <QuickForm form={form} choices={choices} rights={rights} onFull={() => setFull(true)} />}
    </Dialog>
  );
}

export function SaveButton({ form }: { form: BookingForm }) {
  const t = useTranslations();
  const again = form.failure?.code === "booking_warnings";
  return (
    <button type="button" className={primary} disabled={form.busy || !form.ready} onClick={() => form.save(again)}>
      {form.busy ? t("common.loading") : again ? t("clinic.book.bookAnyway") : form.ticket ? t("common.save") : t("clinic.book.schedule")}
    </button>
  );
}

function QuickForm({ form, choices, rights, onFull }: { form: BookingForm; choices: BookingChoices; rights: BookRights; onFull: () => void }) {
  const t = useTranslations();
  const step = choices.settings.slotMinutes;
  return (
    <div className="flex flex-col gap-3.5 pt-1">
      <div className="flex flex-col gap-1.5">
        <Ask icon="time">{t("clinic.book.when")}</Ask>
        <div className="flex gap-2">
          <input type="date" value={form.day} aria-label={t("clinic.book.when")} onChange={(e) => { if (e.target.value) form.setDay(e.target.value); }} className={`min-w-0 flex-1 ${inputClass}`} />
          <TimeSelect value={form.lines[0]?.start ?? form.start} step={step} to={1440 - step} label={t("clinic.book.at")} className="w-28" onChange={form.moveTo} />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Ask icon="employees">{t("clinic.book.which")}</Ask>
        <EmployeeSelect choices={choices} serviceId={form.lines[0]?.serviceId} value={form.lines[0]?.employeeId ?? form.who} onChange={form.giveTo} />
      </div>
      <ClientPicker label={<Ask icon="clients">{t("clinic.book.who")}</Ask>} value={form.client} onChange={form.setClient} canAdd={rights.addClient} />
      <div className="flex flex-col gap-1.5">
        <Ask icon="services">{t("clinic.book.what")}</Ask>
        {form.lines.map((l) => (
          <div key={l.key} className="flex items-center gap-1 text-sm">
            <button type="button" className="flex h-11 w-8 shrink-0 items-center justify-center text-accent pointer-fine:h-7" aria-label={t("clinic.book.removeService")} onClick={() => form.remove(l.key)}><Icon name="close" size={16} /></button>
            <span className="min-w-0 flex-1 truncate">{choices.services.find((s) => s.id === l.serviceId)?.name}</span>
            <span className="tabular shrink-0 text-muted">{t("clinic.minutes", { n: l.minutes })} · {formatMoney(form.priceOf(l))}</span>
          </div>
        ))}
        <Combo label={t("clinic.book.what")} placeholder={t(form.lines.length ? "clinic.book.addService" : "clinic.book.typeService")} options={serviceChoices(choices)} onPick={(s) => form.add(s.id)} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Ask icon="tag">{t("clinic.book.typeAsk")}</Ask>
        <TypeSelect value={form.type} onChange={form.setType} types={choices.settings.appointmentTypes} />
      </div>
      <Refusal failure={form.failure} />
      <div className="mt-1 flex justify-end gap-2">
        <button type="button" className={outline} onClick={onFull}>{t("clinic.book.details")}</button>
        <SaveButton form={form} />
      </div>
    </div>
  );
}
