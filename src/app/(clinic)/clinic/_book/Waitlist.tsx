"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/components/ui";
import { formatClock } from "@/lib/attendance/schedule";
import { waitlistAddAction, waitlistRemoveAction } from "../actions";
import type { Failure } from "../result";
import { ClientPicker, type PickedClient } from "../../_ui/ClientPicker";
import { TimeSelect } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Dialog, iconButton, outline, pill, plain, Refusal } from "../../_ui/parts";
import { shortDay } from "../../_ui/time";
import { EmployeeSelect, ServiceSelect } from "./BookingDialog";
import type { BookingChoices, BookRights, WaitlistRow } from "./shared";

export function Waitlist({ rows, onBook, onAdd }: { rows: WaitlistRow[]; onBook: (row: WaitlistRow) => void; onAdd: () => void }) {
  const t = useTranslations();
  const locale = useLocale();
  const [busy, start] = useTransition();
  return (
    <div className="flex flex-col gap-2 px-3 pb-3">
      {rows.length === 0 && <p className="py-1 text-sm text-muted">{t("clinic.waitlist.empty")}</p>}
      <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
        {rows.map((row) => (
          <li key={row.id} className="rounded-md border border-rule p-2.5 text-sm">
            <div className="flex items-start justify-between gap-1">
              <span className="font-semibold">{row.clientName}</span>
              <button
                type="button" className={`${iconButton} -mt-2 -mr-2`} disabled={busy} aria-label={t("clinic.waitlist.remove", { name: row.clientName })}
                onClick={() => start(async () => void (await waitlistRemoveAction(row.id)))}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <p className="text-muted">
              {[
                row.service ?? t("clinic.book.anyService"),
                row.employee,
                row.preferredDay ? shortDay(row.preferredDay, locale) : null,
                row.fromMinute != null && row.toMinute != null ? `${formatClock(row.fromMinute)}–${formatClock(row.toMinute)}` : null,
              ].filter(Boolean).join(" · ")}
            </p>
            {row.comment && <p className="mt-0.5">{row.comment}</p>}
            <button type="button" className={`${plain} -ml-3`} onClick={() => onBook(row)}>{t("clinic.waitlist.book")}</button>
          </li>
        ))}
      </ul>
      <button type="button" className={outline} onClick={onAdd}>{t("clinic.waitlist.add")}</button>
    </div>
  );
}

export function WaitlistDialog({ choices, rights, day, onClose, onSaved }: {
  choices: BookingChoices; rights: BookRights; day: string; onClose: () => void; onSaved: () => void;
}) {
  const t = useTranslations();
  const [client, setClient] = useState<PickedClient | null>(null);
  const [serviceId, setServiceId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [preferred, setPreferred] = useState(day);
  const [from, setFrom] = useState(choices.settings.dayStart);
  const [to, setTo] = useState(choices.settings.dayEnd);
  const [comment, setComment] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () =>
    start(async () => {
      const result = await waitlistAddAction({
        clientId: client!.id, serviceId: serviceId || null, employeeId: employeeId || null, preferredDay: preferred || null,
        fromMinute: from, toMinute: to, comment: comment || null,
      });
      if (result.ok) onSaved();
      else setFailure(result);
    });
  return (
    <Dialog
      title={t("clinic.waitlist.add")} onClose={onClose}
      footer={<button type="button" className={pill} disabled={busy || !client || to <= from} onClick={save}>{t("clinic.waitlist.add")}</button>}
    >
      <div className="flex flex-col gap-4">
        <Field label={t("clinic.book.who")} required><ClientPicker value={client} onChange={setClient} canAdd={rights.addClient} /></Field>
        <Field label={t("clinic.book.what")}><ServiceSelect any choices={choices} value={serviceId} onChange={setServiceId} /></Field>
        <Field label={t("clinic.book.which")}><EmployeeSelect any choices={choices} serviceId={serviceId} value={employeeId} onChange={setEmployeeId} /></Field>
        <Field label={t("clinic.waitlist.day")}><input type="date" value={preferred} onChange={(e) => setPreferred(e.target.value)} className={inputClass} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("clinic.book.from")}><TimeSelect value={from} step={30} label={t("clinic.book.from")} onChange={setFrom} /></Field>
          <Field label={t("clinic.book.to")}><TimeSelect value={to} step={30} label={t("clinic.book.to")} onChange={setTo} /></Field>
        </div>
        <Field label={t("common.notes")}><input value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} className={inputClass} /></Field>
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
