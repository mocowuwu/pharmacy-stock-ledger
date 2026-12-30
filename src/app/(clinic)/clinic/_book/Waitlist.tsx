"use client";

import { useEffect, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatClock } from "@/lib/attendance/schedule";
import type { WaitTime } from "@/lib/clinic/waitlist";
import { saveWaitlistAction, waitlistRemoveAction } from "../actions";
import type { Failure } from "../result";
import { ClientPicker, type PickedClient } from "../../_ui/ClientPicker";
import { Ask, Check, TimeSelect } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Dialog, Refusal } from "../../_ui/parts";
import { iconButton, outline, primary, plain } from "../../_ui/styles";
import { duration, shortDay } from "../../_ui/time";
import { EmployeeSelect, ServiceSelect } from "./choices";
import type { BookingChoices, BookRights, WaitlistRow } from "./shared";

const timesOf = (row: WaitlistRow): WaitTime[] => [
  ...(row.preferredDay ? [{ day: row.preferredDay, from: row.fromMinute, to: row.toMinute }] : []), ...row.alternatives,
];

export function Waitlist({ rows, today, onBook, onAdd, onEdit, onDrag }: {
  rows: WaitlistRow[]; today: string; onBook: (row: WaitlistRow) => void; onAdd: () => void; onEdit: (row: WaitlistRow) => void;
  onDrag: (row: WaitlistRow | null) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [busy, start] = useTransition();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, []);
  const when = (time: WaitTime) => `${time.day === today ? t("clinic.book.today") : shortDay(time.day, locale)}${time.from != null && time.to != null ? ` ${formatClock(time.from)}–${formatClock(time.to)}` : ""}`;
  return (
    <div className="flex flex-col gap-2 px-2 pb-2">
      <button type="button" className={outline} onClick={onAdd}>{t("clinic.waitlist.add")}</button>
      {rows.length > 0 && <p className="text-xs text-muted max-md:hidden">{t("clinic.waitlist.dragHint")}</p>}
      <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto empty:hidden">
        {rows.map((row) => (
          <li
            key={row.id} draggable className="cursor-grab rounded-sm border border-line p-2 text-sm"
            onDragStart={(e) => { e.dataTransfer.effectAllowed = "copyMove"; e.dataTransfer.setData("text/plain", row.id); onDrag(row); }} onDragEnd={() => onDrag(null)}
          >
            <div className="flex items-start justify-between gap-1">
              <span className="font-medium">{row.clientName}</span>
              <button
                type="button" className={`${iconButton} -mt-1.5 -mr-1.5`} disabled={busy} aria-label={t("clinic.waitlist.remove", { name: row.clientName })}
                onClick={() => start(async () => void (await waitlistRemoveAction(row.id)))}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            {row.arrivedAt && now != null && (
              <p className="font-medium text-warning-ink"><Icon name="time" size={14} className="mr-1 inline align-[-2px]" />{t("clinic.waitlist.waited", { time: duration(Math.max(0, Math.floor((now - row.arrivedAt.getTime()) / 60_000))) })}</p>
            )}
            <p className="text-muted">{row.service ?? t("clinic.book.anyService")} · {row.employee ?? t("clinic.waitlist.firstAvailable")}</p>
            {timesOf(row).map((time, i) => <p key={i} className="tabular text-muted">{when(time)}</p>)}
            {row.comment && <p className="mt-0.5">{row.comment}</p>}
            <div className="-ml-2 flex"><button type="button" className={plain} onClick={() => onBook(row)}>{t("clinic.waitlist.book")}</button><button type="button" className={plain} onClick={() => onEdit(row)}>{t("common.edit")}</button></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WaitlistDialog({ choices, rights, day, row, onClose, onSaved }: {
  choices: BookingChoices; rights: BookRights; day: string; row: WaitlistRow | null; onClose: () => void; onSaved: () => void;
}) {
  const t = useTranslations();
  const { dayStart, dayEnd } = choices.settings;
  const [client, setClient] = useState<PickedClient | null>(row ? { id: row.clientId, name: row.clientName, phone: row.phone } : null);
  const [serviceId, setServiceId] = useState(row?.serviceId ?? "");
  const [employeeId, setEmployeeId] = useState(row?.employeeId ?? "");
  const [here, setHere] = useState(row?.arrivedAt != null);
  const [times, setTimes] = useState<WaitTime[]>(row ? timesOf(row) : [{ day, from: dayStart, to: dayEnd }]);
  const [comment, setComment] = useState(row?.comment ?? "");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (i: number, change: Partial<WaitTime>) => setTimes(times.map((x, j) => (j === i ? { ...x, ...change } : x)));
  const save = () =>
    start(async () => {
      const result = await saveWaitlistAction({ id: row?.id, clientId: client!.id, serviceId: serviceId || null, employeeId: employeeId || null, times, here, comment });
      if (result.ok) onSaved();
      else setFailure(result);
    });
  return (
    <Dialog
      title={t(row ? "clinic.waitlist.edit" : "clinic.waitlist.add")} onClose={onClose}
      footer={<button type="button" className={primary} disabled={busy || !client} onClick={save}>{t(row ? "common.save" : "clinic.waitlist.add")}</button>}
    >
      <div className="flex flex-col gap-4">
        <ClientPicker label={<Ask icon="clients">{t("clinic.book.who")}</Ask>} value={client} onChange={setClient} canAdd={rights.addClient} />
        <div className="flex flex-col gap-1.5"><Ask icon="services">{t("clinic.book.what")}</Ask><ServiceSelect any choices={choices} value={serviceId} onChange={setServiceId} /></div>
        <div className="flex flex-col gap-1.5"><Ask icon="employees">{t("clinic.book.which")}</Ask><EmployeeSelect any={t("clinic.waitlist.firstAvailable")} choices={choices} serviceId={serviceId} value={employeeId} onChange={setEmployeeId} /></div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5"><Ask icon="time">{t("clinic.waitlist.times")}</Ask></legend>
          {times.map((time, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 rounded-sm border border-line p-2.5 sm:grid-cols-[1.3fr_1fr_1fr_auto] sm:border-0 sm:p-0">
              <input type="date" value={time.day} aria-label={t("clinic.book.when")} onChange={(e) => e.target.value && set(i, { day: e.target.value })} className={`${inputClass} max-sm:col-span-2`} />
              <button type="button" className={`${iconButton} sm:order-last`} aria-label={t("clinic.waitlist.removeTime")} onClick={() => setTimes(times.filter((_, j) => j !== i))}><Icon name="trash" size={18} /></button>
              <TimeSelect value={time.from ?? dayStart} step={30} label={t("clinic.book.from")} onChange={(from) => set(i, { from, to: Math.max(from + 30, time.to ?? dayEnd) })} />
              <TimeSelect value={time.to ?? dayEnd} step={30} from={(time.from ?? dayStart) + 30} label={t("clinic.book.to")} onChange={(to) => set(i, { to, from: time.from ?? dayStart })} />
            </div>
          ))}
          {times.length === 0 && <p className="text-sm text-muted">{t("clinic.waitlist.anyDay")}</p>}
          {times.length < 10 && <button type="button" className={`${plain} -ml-2 self-start`} onClick={() => setTimes([...times, { day: times.at(-1)?.day ?? day, from: dayStart, to: dayEnd }])}><Icon name="plus" size={18} /> {t("clinic.waitlist.addTime")}</button>}
        </fieldset>
        <Check checked={here} onChange={setHere}>{t("clinic.waitlist.here")}</Check>
        <Field label={t("common.notes")}><input value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} className={inputClass} /></Field>
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
