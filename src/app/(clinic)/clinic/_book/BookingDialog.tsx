"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/components/ui";
import { addDay, isoWeekday } from "@/lib/attendance/schedule";
import { formatMoney } from "@/lib/format/money";
import { blockAction, bookAction } from "../actions";
import type { Failure } from "../result";
import { ClientPicker, type PickedClient } from "../../_ui/ClientPicker";
import { Check, MinutesInput, MoneyInput, TimeSelect } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Dialog, iconButton, outline, pill, Refusal } from "../../_ui/parts";
import { duration, weekdayName } from "../../_ui/time";
import type { BookingChoices, BookRights, Slot, TicketDetail } from "./shared";

type Line = {
  key: number;
  serviceId: string;
  employeeId: string;
  resourceId: string | null;
  start: number;
  minutes: number;
  qty: number;
  price: number | null;
  redeemsItemId: string | null;
};
export type BookingSeed = {
  slot: Slot;
  client?: PickedClient | null;
  serviceId?: string | null;
  waitlistId?: string | null;
  /** Editing one already on the book. */
  ticket?: TicketDetail | null;
  notes?: string | null;
};

type Repeat = { frequency: "weekly" | "monthly"; interval: number; weekdays: number[]; until: string };

/**
 * Booking, in the two sizes the clinic works in: the quick form asks who, when
 * and what; "Appt Details" opens the rest on the same form, so nothing typed is
 * lost in between.
 */
export function BookingDialog({ seed, choices, rights, onClose, onSaved }: {
  seed: BookingSeed;
  choices: BookingChoices;
  rights: BookRights;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations();
  const ticket = seed.ticket ?? null;
  const [tab, setTab] = useState<"appointment" | "block">("appointment");
  const [full, setFull] = useState(ticket != null);
  return (
    <Dialog
      title={ticket ? t("clinic.book.editTitle", { number: ticket.number }) : t("clinic.book.createTitle")}
      onClose={onClose} wide={full}
    >
      {!ticket && !full && (
        <div className="mb-4 flex border-b border-rule" role="tablist">
          {(["appointment", "block"] as const).map((key) => (
            <button
              key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`min-h-11 flex-1 border-b-2 text-sm font-semibold ${tab === key ? "border-accent text-accent" : "border-transparent text-muted"}`}
            >
              {t(`clinic.book.tab.${key}`)}
            </button>
          ))}
        </div>
      )}
      {tab === "block" ? (
        <BlockForm slot={seed.slot} choices={choices} onSaved={onSaved} />
      ) : (
        <AppointmentForm seed={seed} choices={choices} rights={rights} full={full} onFull={() => setFull(true)} onSaved={onSaved} />
      )}
    </Dialog>
  );
}

function AppointmentForm({ seed, choices, rights, full, onFull, onSaved }: {
  seed: BookingSeed; choices: BookingChoices; rights: BookRights; full: boolean; onFull: () => void; onSaved: () => void;
}) {
  const t = useTranslations();
  const ticket = seed.ticket ?? null;
  const step = choices.settings.slotMinutes;
  const firstEmployee = seed.slot.employeeId ?? choices.employees[0]?.id ?? "";

  const newLine = (serviceId: string, start: number, employeeId: string): Line => {
    const service = choices.services.find((s) => s.id === serviceId);
    const able = service?.employeeIds;
    return {
      key: Math.random(), serviceId, start, minutes: service?.minutes ?? 60, qty: 1, price: null,
      employeeId: able && !able.includes(employeeId) ? (able[0] ?? employeeId) : employeeId,
      resourceId: null, redeemsItemId: null,
    };
  };

  const [client, setClient] = useState<PickedClient | null>(
    ticket?.client ? { id: ticket.client.id, name: ticket.client.name, phone: ticket.client.phone } : (seed.client ?? null),
  );
  const [day, setDay] = useState(ticket?.day ?? seed.slot.day);
  const [lines, setLines] = useState<Line[]>(() =>
    ticket
      ? ticket.lines.filter((l) => l.kind === "service").map((l, i) => ({
          key: i, serviceId: l.serviceId!, employeeId: l.employeeId!, resourceId: l.resourceId, start: l.start!, minutes: l.minutes!,
          qty: l.qty, price: l.unitPrice, redeemsItemId: l.redeemsItemId,
        }))
      : [newLine(seed.serviceId ?? "", seed.slot.minute, firstEmployee)],
  );
  const [type, setType] = useState(ticket?.appointmentType ?? "");
  const [notes, setNotes] = useState(ticket?.notes ?? seed.notes ?? "");
  const [before, setBefore] = useState(ticket?.blockBefore ?? 0);
  const [after, setAfter] = useState(ticket?.blockAfter ?? 0);
  const [deposit, setDeposit] = useState<number | null>(ticket?.depositRequired ?? null);
  const [repeat, setRepeat] = useState<Repeat | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();

  const set = (key: number, change: Partial<Line>) => {
    setFailure(null);
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...change } : l)));
  };
  /** Shifts what follows, so a longer first service does not land on the second. */
  const pickService = (line: Line, serviceId: string) => {
    const fresh = newLine(serviceId, line.start, line.employeeId);
    setFailure(null);
    setLines((all) => {
      const at = all.findIndex((l) => l.key === line.key);
      const by = fresh.minutes - line.minutes;
      return all.map((l, i) => (i === at ? { ...fresh, key: line.key } : i > at ? { ...l, start: Math.min(1435, l.start + by) } : l));
    });
  };
  const addLine = () => {
    const last = lines.at(-1);
    setLines([...lines, newLine("", last ? Math.min(1435, last.start + last.minutes) : seed.slot.minute, last?.employeeId ?? firstEmployee)]);
  };

  const ready = client != null && lines.length > 0 && lines.every((l) => l.serviceId && l.employeeId && l.minutes > 0);
  const save = (acceptWarnings: boolean) =>
    start(async () => {
      const result = await bookAction({
        ticketId: ticket?.id ?? null,
        clientId: client?.id ?? null,
        day,
        lines: lines.map((l) => ({
          serviceId: l.serviceId, employeeId: l.employeeId, resourceId: l.resourceId, startMinute: l.start,
          durationMinutes: l.minutes, qty: l.qty, unitPrice: l.price, redeemsItemId: l.redeemsItemId,
        })),
        appointmentType: type || null,
        confirmation: ticket?.confirmation,
        notes: notes || null,
        blockBefore: before,
        blockAfter: after,
        depositRequired: deposit,
        recurrence: repeat,
        waitlistId: seed.waitlistId ?? null,
        acceptWarnings,
      });
      if (result.ok) onSaved();
      else setFailure(result);
    });

  const total = lines.reduce((sum, l) => sum + l.qty * (l.price ?? choices.services.find((s) => s.id === l.serviceId)?.price ?? 0), 0);

  return (
    <div className="flex flex-col gap-4">
      <Field label={t("clinic.book.who")} required>
        <ClientPicker value={client} onChange={setClient} canAdd={rights.addClient} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("clinic.book.when")} required>
          <input type="date" value={day} onChange={(e) => { setDay(e.target.value); setFailure(null); }} className={inputClass} />
        </Field>
        {!full && lines[0] && (
          <Field label={t("clinic.book.at")} required>
            <TimeSelect value={lines[0].start} step={step} to={1440 - step} label={t("clinic.book.at")} onChange={(m) => set(lines[0].key, { start: m })} />
          </Field>
        )}
        {full && (
          <Field label={t("clinic.book.type")}>
            <TypeSelect value={type} onChange={setType} types={choices.settings.appointmentTypes} />
          </Field>
        )}
      </div>

      {full ? (
        <div>
          <p className="mb-2 text-sm font-medium">{t("clinic.book.what")}</p>
          <ul className="flex flex-col gap-3">
            {lines.map((line) => (
              <li key={line.key} className="rounded-md border border-rule p-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1"><ServiceSelect choices={choices} value={line.serviceId} onChange={(id) => pickService(line, id)} /></div>
                  <button
                    type="button" className={iconButton} disabled={lines.length === 1} aria-label={t("clinic.book.removeService")}
                    onClick={() => setLines(lines.filter((l) => l.key !== line.key))}
                  >
                    <Icon name="trash" size={18} />
                  </button>
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <Small label={t("clinic.book.at")}><TimeSelect value={line.start} step={step} to={1440 - step} label={t("clinic.book.at")} onChange={(m) => set(line.key, { start: m })} /></Small>
                  <Small label={t("clinic.book.minutes")}><MinutesInput value={line.minutes} label={t("clinic.book.minutes")} onChange={(m) => set(line.key, { minutes: m })} /></Small>
                  <Small label={t("clinic.book.with")}><EmployeeSelect choices={choices} serviceId={line.serviceId} value={line.employeeId} onChange={(id) => set(line.key, { employeeId: id })} /></Small>
                  <Small label={t("clinic.book.price")}>
                    <MoneyInput
                      value={line.price ?? choices.services.find((s) => s.id === line.serviceId)?.price ?? 0} label={t("clinic.book.price")}
                      disabled={!rights.price} onChange={(price) => set(line.key, { price })}
                    />
                  </Small>
                  {choices.resources.length > 0 && (
                    <div className="col-span-2 sm:col-span-4">
                      <Small label={t("clinic.book.room")}>
                        <select value={line.resourceId ?? ""} onChange={(e) => set(line.key, { resourceId: e.target.value || null })} className={inputClass}>
                          <option value="">{t("clinic.book.roomAuto")}</option>
                          {choices.resources.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </select>
                      </Small>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <button type="button" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent" onClick={addLine}>
              <Icon name="plus" size={16} /> {t("clinic.book.addService")}
            </button>
            <span className="tabular text-sm text-muted">
              {duration(lines.reduce((s, l) => s + l.minutes, 0))} · <span className="font-semibold text-foreground">{formatMoney(total)}</span>
            </span>
          </div>
        </div>
      ) : (
        lines[0] && (
          <>
            <Field label={t("clinic.book.which")} required>
              <EmployeeSelect choices={choices} serviceId={lines[0].serviceId} value={lines[0].employeeId} onChange={(id) => set(lines[0].key, { employeeId: id })} />
            </Field>
            <Field label={t("clinic.book.what")} required>
              <ServiceSelect choices={choices} value={lines[0].serviceId} onChange={(id) => pickService(lines[0], id)} />
            </Field>
            <Field label={t("clinic.book.type")}>
              <TypeSelect value={type} onChange={setType} types={choices.settings.appointmentTypes} />
            </Field>
          </>
        )
      )}

      {full && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label={t("clinic.book.before")}><MinutesInput value={before} max={240} label={t("clinic.book.before")} onChange={setBefore} /></Field>
            <Field label={t("clinic.book.after")}><MinutesInput value={after} max={240} label={t("clinic.book.after")} onChange={setAfter} /></Field>
            <div className="col-span-2 sm:col-span-1">
              <Field label={t("clinic.book.deposit")} hint={t("clinic.book.depositHint")}><MoneyInput value={deposit} label={t("clinic.book.deposit")} onChange={setDeposit} /></Field>
            </div>
          </div>
          <Field label={t("common.notes")}>
            <textarea rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
          </Field>
          {!ticket && <RepeatFields value={repeat} onChange={setRepeat} day={day} />}
        </>
      )}

      <Refusal failure={failure} />
      <div className="sticky -bottom-4 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-rule bg-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-bottom-5 sm:-mx-5 sm:-mb-5 sm:px-5">
        {!full && <button type="button" className={outline} onClick={onFull}>{t("clinic.book.details")}</button>}
        {failure?.code === "booking_warnings" ? (
          <button type="button" className={pill} disabled={busy} onClick={() => save(true)}>{t("clinic.book.bookAnyway")}</button>
        ) : (
          <button type="button" className={pill} disabled={busy || !ready} onClick={() => save(false)}>
            {busy ? t("common.loading") : ticket ? t("common.save") : t("clinic.book.schedule")}
          </button>
        )}
      </div>
    </div>
  );
}

export function Small({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted">{label}{children}</label>;
}

export function ServiceSelect({ choices, value, onChange, any }: {
  choices: BookingChoices; value: string; onChange: (id: string) => void; any?: boolean;
}) {
  const t = useTranslations();
  const groups = new Map<string, BookingChoices["services"]>();
  for (const s of choices.services) groups.set(s.category, [...(groups.get(s.category) ?? []), s]);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={t("clinic.book.what")} className={inputClass}>
      <option value="" disabled={!any}>{t(any ? "clinic.book.anyService" : "clinic.book.pickService")}</option>
      {[...groups].map(([category, list]) => (
        <optgroup key={category} label={category}>
          {list.map((s) => <option key={s.id} value={s.id}>{s.name} ({duration(s.minutes)}, {formatMoney(s.price)})</option>)}
        </optgroup>
      ))}
    </select>
  );
}

export function EmployeeSelect({ choices, value, onChange, serviceId, any }: {
  choices: BookingChoices; value: string; onChange: (id: string) => void; serviceId?: string; any?: boolean;
}) {
  const t = useTranslations();
  const able = choices.services.find((s) => s.id === serviceId)?.employeeIds;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={t("clinic.book.which")} className={inputClass}>
      {any && <option value="">{t("clinic.book.anyEmployee")}</option>}
      {choices.employees.map((e) => (
        <option key={e.id} value={e.id}>{e.name}{able && !able.includes(e.id) ? ` (${t("clinic.book.notTheirService")})` : ""}</option>
      ))}
    </select>
  );
}

function TypeSelect({ value, onChange, types }: { value: string; onChange: (v: string) => void; types: string[] }) {
  const t = useTranslations();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
      <option value="">{t("clinic.book.noType")}</option>
      {[...new Set([...types, ...(value ? [value] : [])])].map((name) => <option key={name} value={name}>{name}</option>)}
    </select>
  );
}

export function RepeatFields({ value, onChange, day }: { value: Repeat | null; onChange: (v: Repeat | null) => void; day: string }) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <div className="rounded-md border border-rule px-3 py-1">
      <Check
        checked={value != null}
        onChange={(on) => onChange(on ? { frequency: "weekly", interval: 1, weekdays: [isoWeekday(day)], until: addDay(day, 28) } : null)}
      >
        {t("clinic.book.repeats")}
      </Check>
      {value && (
        <div className="flex flex-col gap-3 pb-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {t("clinic.book.every")}
            <input
              type="number" min={1} max={12} value={value.interval} aria-label={t("clinic.book.every")}
              onChange={(e) => onChange({ ...value, interval: Math.max(1, Math.min(12, Number(e.target.value) || 1)) })}
              className={`tabular w-20 ${inputBase}`}
            />
            <select
              value={value.frequency} aria-label={t("clinic.book.repeats")} className={inputBase}
              onChange={(e) => onChange({ ...value, frequency: e.target.value === "monthly" ? "monthly" : "weekly" })}
            >
              <option value="weekly">{t("clinic.book.week")}</option>
              <option value="monthly">{t("clinic.book.month")}</option>
            </select>
            {t("clinic.book.until")}
            <input
              type="date" min={day} value={value.until} aria-label={t("clinic.book.until")}
              onChange={(e) => onChange({ ...value, until: e.target.value })} className={inputBase}
            />
          </div>
          {value.frequency === "weekly" && (
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                const on = value.weekdays.includes(d);
                return (
                  <button
                    key={d} type="button" aria-pressed={on}
                    onClick={() => onChange({ ...value, weekdays: on ? value.weekdays.filter((x) => x !== d) : [...value.weekdays, d].sort() })}
                    className={`min-h-11 min-w-11 rounded-md border px-2 text-sm font-medium ${on ? "border-accent bg-accent text-accent-contrast" : "border-rule"}`}
                  >
                    {weekdayName(d, locale)}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function BlockForm({ slot, choices, onSaved }: { slot: Slot; choices: BookingChoices; onSaved: () => void }) {
  const t = useTranslations();
  const step = choices.settings.slotMinutes;
  const [owner, setOwner] = useState(`e:${slot.employeeId ?? choices.employees[0]?.id ?? ""}`);
  const [day, setDay] = useState(slot.day);
  const [from, setFrom] = useState(slot.minute);
  const [to, setTo] = useState(Math.min(1440, slot.minute + 60));
  const [description, setDescription] = useState("");
  const [repeat, setRepeat] = useState<Repeat | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () =>
    start(async () => {
      const id = owner.slice(2);
      const result = await blockAction({
        employeeId: owner.startsWith("e:") ? id : null, resourceId: owner.startsWith("r:") ? id : null,
        day, startMinute: from, endMinute: to, description: description || null, recurrence: repeat,
      });
      if (result.ok) onSaved();
      else setFailure(result);
    });
  return (
    <div className="flex flex-col gap-4">
      <Field label={t("clinic.book.blockWho")} required>
        <select value={owner} onChange={(e) => setOwner(e.target.value)} className={inputClass}>
          <optgroup label={t("clinic.nav.employees")}>
            {choices.employees.map((e) => <option key={e.id} value={`e:${e.id}`}>{e.name}</option>)}
          </optgroup>
          {choices.resources.length > 0 && (
            <optgroup label={t("clinic.nav.resources")}>
              {choices.resources.map((r) => <option key={r.id} value={`r:${r.id}`}>{r.name}</option>)}
            </optgroup>
          )}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">
          <Field label={t("clinic.book.when")} required><input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={inputClass} /></Field>
        </div>
        <Field label={t("clinic.book.from")}><TimeSelect value={from} step={step} label={t("clinic.book.from")} onChange={(m) => { setFrom(m); if (to <= m) setTo(Math.min(1440, m + step)); }} /></Field>
        <Field label={t("clinic.book.to")}><TimeSelect value={to} step={step} from={from + step} label={t("clinic.book.to")} onChange={setTo} /></Field>
      </div>
      <Field label={t("clinic.book.blockWhy")}>
        <input value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} placeholder={t("clinic.book.blockWhyHint")} className={inputClass} />
      </Field>
      <RepeatFields value={repeat} onChange={setRepeat} day={day} />
      <Refusal failure={failure} />
      <div className="flex justify-end">
        <button type="button" className={pill} disabled={busy} onClick={save}>{t("clinic.book.block")}</button>
      </div>
    </div>
  );
}
