"use client";

import { useEffect, useState, useTransition } from "react";
import type { Recurrence } from "@/lib/clinic/scheduling";
import { bookAction, lastPricesAction, loadClient, saveContactAction, choicesAtAction } from "../actions";
import type { Failure } from "../result";
import type { PickedClient } from "../../_ui/ClientPicker";
import { termsFor, type BookingChoices, type BookRights, type Slot, type TicketDetail } from "./shared";
import type { ClientSummary } from "@/lib/dal/clinic/book";

export type Line = {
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
/** Sold along with the visit; it goes on the bill, not on the book. */
export type Extra = { key: number; kind: "product" | "package"; id: string; name: string; price: number; qty: number };

export type BookingSeed = {
  slot: Slot;
  client?: PickedClient | null;
  serviceId?: string | null;
  waitlistId?: string | null;
  /** Editing one already on the book. */
  ticket?: TicketDetail | null;
  notes?: string | null;
  /** Straight into every detail, or onto the other side of the small window. */
  open?: "details" | "block";
};

const LATEST = 1435;

/**
 * A booking being written. The small window and the full one are two views of
 * this, so nothing typed is lost going from one to the other.
 */
export function useBooking(seed: BookingSeed, opened: BookingChoices, rights: BookRights, onSaved: () => void) {
  // A visit moved to another clinic is booked from what that one has.
  const [choices, setChoices] = useState(opened);
  const ticket = seed.ticket ?? null;
  const services = ticket?.lines.filter((l) => l.kind === "service" && l.start != null) ?? [];
  const terms = (serviceId: string, employeeId: string) => termsFor(choices.services.find((s) => s.id === serviceId), employeeId);
  const newLine = (serviceId: string, start: number, employeeId: string): Line => {
    const able = choices.services.find((s) => s.id === serviceId)?.employeeIds;
    const who = able && !able.includes(employeeId) ? (able[0] ?? employeeId) : employeeId;
    return { key: Math.random(), serviceId, start, minutes: terms(serviceId, who).minutes, qty: 1, price: null, employeeId: who, resourceId: seed.slot.resourceId ?? null, redeemsItemId: null };
  };

  const [client, setClient] = useState<PickedClient | null>(
    ticket?.client ? { id: ticket.client.id, name: ticket.client.name, phone: ticket.client.phone } : (seed.client ?? null),
  );
  const [day, setDay] = useState(ticket?.day ?? seed.slot.day);
  const [start, setStart] = useState(services[0]?.start ?? seed.slot.minute);
  const [who, setWho] = useState(services[0]?.employeeId ?? seed.slot.employeeId ?? choices.employees[0]?.id ?? "");
  const [lines, setLines] = useState<Line[]>(() =>
    ticket
      ? services.map((l, i) => ({
          key: i, serviceId: l.serviceId!, employeeId: l.employeeId!, resourceId: l.resourceId, start: l.start!, minutes: l.minutes!,
          qty: l.qty, price: l.unitPrice, redeemsItemId: l.redeemsItemId,
        }))
      : seed.serviceId ? [newLine(seed.serviceId, seed.slot.minute, who)] : [],
  );
  const [extras, setExtras] = useState<Extra[]>([]);
  const [promotionIds, setPromotionIds] = useState<string[]>(ticket?.offers.promotionIds ?? []);
  const [type, setType] = useState(ticket?.appointmentType ?? "");
  const [notes, setNotes] = useState(ticket?.notes ?? seed.notes ?? "");
  const [before, setBefore] = useState(ticket?.blockBefore ?? 0);
  const [after, setAfter] = useState(ticket?.blockAfter ?? 0);
  const [deposit, setDeposit] = useState<number | null>(ticket?.depositRequired ?? null);
  const [repeat, setRepeat] = useState<Recurrence | null>(null);
  const [referrer, setReferrer] = useState<PickedClient | null>(ticket?.referredBy ?? null);
  const [address, setAddress] = useState(ticket?.address ?? "");
  const [meetingUrl, setMeetingUrl] = useState(ticket?.meetingUrl ?? "");
  const [summary, setSummary] = useState<ClientSummary | null>(ticket?.client ?? null);
  const [contact, setContact] = useState<{ phone: string; email: string } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, begin] = useTransition();

  const clientId = client?.id;
  useEffect(() => {
    if (!clientId) return;
    let live = true;
    void loadClient(clientId).then((r) => { if (live && r.ok) setSummary(r.data); });
    return () => { live = false; };
  }, [clientId]);

  /** What this client paid last time, for the services on the form. */
  const [last, setLast] = useState<Record<string, number>>({});
  const asked = lines.map((l) => l.serviceId).join();
  const previous = choices.settings.previousPrice;
  useEffect(() => {
    if (previous === "off" || !clientId || !asked) return;
    let live = true;
    void lastPricesAction(clientId, asked.split(",")).then((r) => { if (live && r.ok) setLast(r.data); });
    return () => { live = false; };
  }, [previous, clientId, asked]);
  /** A new line is charged at last time's price by itself only when the owner chose "always". */
  const priceOf = (l: Line) => l.price ?? (previous === "on" && !ticket ? last[l.serviceId] : undefined) ?? terms(l.serviceId, l.employeeId).price;

  const withPerson = (l: Line, employeeId: string): Line => ({
    ...l, employeeId, minutes: l.minutes === terms(l.serviceId, l.employeeId).minutes ? terms(l.serviceId, employeeId).minutes : l.minutes,
  });
  const set = (key: number, change: Partial<Line>) => {
    setFailure(null);
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...change } : l)));
  };
  const setPerson = (key: number, employeeId: string) => { setFailure(null); setLines((all) => all.map((l) => (l.key === key ? withPerson(l, employeeId) : l))); };
  const add = (serviceId: string) => {
    const prev = lines.at(-1);
    setFailure(null);
    setLines([...lines, newLine(serviceId, prev ? Math.min(LATEST, prev.start + prev.minutes) : start, prev?.employeeId ?? who)]);
  };
  const remove = (key: number) => { setFailure(null); setLines((all) => all.filter((l) => l.key !== key)); };
  /** The whole visit moves, so a second service keeps its place after the first. */
  const moveTo = (minute: number) => {
    const by = minute - (lines[0]?.start ?? start);
    setFailure(null);
    setStart(minute);
    setLines((all) => all.map((l) => ({ ...l, start: Math.max(0, Math.min(LATEST, l.start + by)) })));
  };
  const giveTo = (employeeId: string) => { setFailure(null); setWho(employeeId); setLines((all) => all.map((l) => withPerson(l, employeeId))); };

  const moveClinic = (clinicId: string) =>
    begin(async () => {
      const found = await choicesAtAction(clinicId);
      if (!found.ok) return setFailure(found);
      const there = found.data;
      setFailure(null);
      setChoices(there);
      // Whoever works there too stays; the room does not come along.
      setLines((all) => all.map((l) => {
        const able = there.services.find((s) => s.id === l.serviceId)?.employeeIds;
        const team = there.employees.filter((e) => !able || able.includes(e.id));
        return { ...l, resourceId: null, employeeId: team.some((e) => e.id === l.employeeId) ? l.employeeId : (team[0]?.id ?? "") };
      }));
    });

  const phone = contact?.phone ?? summary?.phone ?? "";
  const email = contact?.email ?? summary?.email ?? "";
  const ready = client != null && lines.length > 0 && lines.every((l) => l.employeeId && l.minutes > 0);
  const total = lines.reduce((sum, l) => sum + l.qty * priceOf(l), 0) + extras.reduce((sum, e) => sum + e.qty * e.price, 0);
  const save = (acceptWarnings: boolean) =>
    begin(async () => {
      if (contact && client && rights.addClient && (contact.phone !== (summary?.phone ?? "") || contact.email !== (summary?.email ?? ""))) {
        const saved = await saveContactAction({ clientId: client.id, ...contact });
        if (!saved.ok) return setFailure(saved);
      }
      const had = ticket?.offers.promotionIds ?? [];
      const promotionsChanged = promotionIds.length !== had.length || promotionIds.some((id) => !had.includes(id));
      const result = await bookAction({
        ticketId: ticket?.id ?? null,
        branchId: choices.clinicId,
        clientId: client?.id ?? null,
        day,
        lines: lines.map((l) => ({
          serviceId: l.serviceId, employeeId: l.employeeId, resourceId: l.resourceId, startMinute: l.start,
          // Null lets the server charge the listed price, or last time's when the owner chose that.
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
        referredBy: referrer?.id ?? null,
        address: address || null,
        meetingUrl: meetingUrl || null,
        extras: extras.map((e) => (e.kind === "product" ? { kind: "product" as const, itemId: e.id, qty: e.qty } : { kind: "package" as const, packageId: e.id, qty: e.qty })),
        promotionIds: promotionsChanged ? promotionIds : undefined,
        acceptWarnings,
      });
      if (result.ok) onSaved();
      else setFailure(result);
    });

  return {
    choices, moveClinic, ticket, client, day, start, who, lines, extras, promotionIds, type, notes, before, after, deposit, repeat, referrer, address, meetingUrl,
    summary: summary?.id === clientId ? summary : null, phone, email, last, failure, busy, ready, total, priceOf,
    setClient: (c: PickedClient | null) => { setClient(c); setContact(null); setFailure(null); },
    setContact: (change: Partial<{ phone: string; email: string }>) => setContact({ phone, email, ...change }),
    setDay: (d: string) => { setDay(d); setFailure(null); },
    setExtras, setPromotionIds, setType, setNotes, setBefore, setAfter, setDeposit, setRepeat, setReferrer, setAddress, setMeetingUrl,
    set, setPerson, add, remove, moveTo, giveTo, save,
  };
}
export type BookingForm = ReturnType<typeof useBooking>;
