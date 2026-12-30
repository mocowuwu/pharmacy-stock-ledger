"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState, useTransition, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { filled } from "@/app/(clinic)/_ui/form";
import { addDay, formatClock } from "@/lib/attendance/schedule";
import { moveAction, unblockAction } from "../actions";
import type { Failure } from "../result";
import { Icon } from "../../_ui/icons";
import { Dialog, Refusal, Strip } from "../../_ui/parts";
import { create, danger, iconButton, neutral, outline, plain, primary } from "../../_ui/styles";
import { longDay, shortDay } from "../../_ui/time";
import { BookingDialog, type BookingSeed } from "./BookingDialog";
import { Grid } from "./Grid";
import { MiniCalendar } from "./MiniCalendar";
import { PeopleFilter } from "./PeopleFilter";
import { TicketDialog } from "./TicketDialog";
import { Waitlist, WaitlistDialog } from "./Waitlist";
import { spotOf, type Book, type BookBlock, type BookingChoices, type BookRights, type BookView, type MovingTile, type Slot, type Spot, type WaitlistRow } from "./shared";

type Open =
  | { kind: "book"; seed: BookingSeed; at: Spot }
  | { kind: "ticket"; id: string; at: Spot }
  | { kind: "block"; block: BookBlock }
  | { kind: "waitlist"; row: WaitlistRow | null }
  | { kind: "move"; tile: MovingTile; slot: Slot; failure: Failure }
  | null;

export function BookScreen({ book, choices, waitlist, rights, day, view, people: asked, branchId, today, nowMinute, brand, bookFor, openTicket }: {
  book: Book;
  choices: BookingChoices;
  waitlist: WaitlistRow[];
  rights: BookRights & { requests: boolean };
  day: string;
  view: BookView;
  /** Whose columns to show; nobody named means everybody. */
  people: string[];
  /** One of the clinic's addresses, when there is more than one. */
  branchId: string | null;
  today: string;
  nowMinute: number;
  brand: string;
  /** A client to open the booking form for, when a profile sent us here. */
  bookFor: BookingSeed["client"] | null;
  /** A visit to open at once, when a list or an email sent us here. */
  openTicket: string | null;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const [people, setPeople] = useState(asked);
  const soon: Slot = { day, minute: day === today ? Math.max(choices.settings.dayStart, Math.min(choices.settings.dayEnd - choices.settings.slotMinutes, Math.ceil(nowMinute / 15) * 15)) : choices.settings.dayStart, employeeId: people.length === 1 ? people[0] : null };
  const [open, setOpen] = useState<Open>(openTicket ? { kind: "ticket", id: openTicket, at: null } : bookFor ? { kind: "book", seed: { slot: soon, client: bookFor }, at: null } : null);
  const [moving, setMoving] = useState<MovingTile | null>(null);
  /** Set aside in the panel, to be put down on another day. */
  const [parked, setParked] = useState<MovingTile | null>(null);
  const [panel, setPanel] = useState(true);
  const [sheet, setSheet] = useState(false);
  /** Being dragged off the waiting list onto a time. */
  const [waiting, setWaiting] = useState<WaitlistRow | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();

  // Two people at two desks work the same book: look again every minute.
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) router.refresh(); }, 60_000);
    return () => clearInterval(timer);
  }, [router]);

  const address = (next: { day?: string; view?: string; people?: string[]; branch?: string | null }) => {
    const query = new URLSearchParams();
    query.set("day", next.day ?? day);
    query.set("view", next.view ?? view);
    const who = next.people ?? people;
    const place = next.branch === undefined ? branchId : next.branch;
    if (who.length > 0) query.set("employee", who.join(","));
    if (place) query.set("branch", place);
    return `/clinic?${query}`;
  };
  const go = (next: { day?: string; view?: string; branch?: string | null }) => {
    setSheet(false);
    if (next.branch !== undefined) setPeople([]);
    router.push(address(next.branch === undefined ? next : { ...next, people: [] }), { scroll: false });
  };
  /** Everybody's day is here already, so choosing whose to show asks the server nothing. */
  const show = (ids: string[]) => {
    setPeople(ids);
    window.history.replaceState(null, "", address({ people: ids }));
  };
  // Somebody who works at no one place in particular is at every one of them.
  const here = <T extends { branchId: string | null }>(list: T[]) => list.filter((x) => !branchId || !x.branchId || x.branchId === branchId);
  const [team, rooms] = [here(book.employees), here(book.rooms)];
  const inView = (x: { employeeId: string | null; resourceId: string | null }) =>
    people.length > 0 ? people.includes(x.employeeId ?? "")
    : !branchId || team.some((e) => e.id === x.employeeId) || rooms.some((r) => r.id === x.resourceId);
  const shown: Book = people.length > 0 || branchId
    ? { ...book, employees: people.length > 0 ? team.filter((e) => people.includes(e.id)) : team, rooms, tiles: book.tiles.filter(inView), blocks: book.blocks.filter(inView) }
    : book;
  const step = view === "week" ? 7 : 1;

  // One key each for what the desk does all day, unless somebody is typing.
  const keys: Record<string, () => void> = {
    n: () => { if (rights.book) setOpen({ kind: "book", seed: { slot: soon }, at: null }); },
    t: () => go({ day: today }), d: () => go({ view: "day" }), w: () => go({ view: "week" }), r: () => { if (rooms.length) go({ view: "rooms" }); },
    ArrowLeft: () => go({ day: addDay(day, -step) }), ArrowRight: () => go({ day: addDay(day, step) }),
  };
  const press = useEffectEvent((event: KeyboardEvent) => {
    const on = event.target as HTMLElement;
    if (event.metaKey || event.ctrlKey || event.altKey || open || sheet || on.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
    const run = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!run) return;
    event.preventDefault();
    run();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => press(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  const drop = (slot: Slot, tile: MovingTile, acceptWarnings = false) =>
    start(async () => {
      const result = await moveAction({
        ticketId: tile.ticketId, day: slot.day,
        // The line was dropped here; the visit starts that much earlier.
        startMinute: Math.max(0, slot.minute - tile.offset),
        employeeId: slot.employeeId, fromEmployeeId: tile.employeeId, resourceId: slot.resourceId, acceptWarnings,
      });
      setMoving(null);
      if (result.ok) {
        setOpen(null);
        setFailure(null);
        setParked(null);
      } else if (result.code === "booking_warnings") setOpen({ kind: "move", tile, slot, failure: result });
      else { setOpen(null); setFailure(result); }
    });

  const convert = (row: WaitlistRow, slot: Slot | null, at: Spot) => {
    setWaiting(null);
    setSheet(false);
    setOpen({
      kind: "book", at,
      seed: {
        slot: slot ? { ...slot, employeeId: slot.employeeId ?? row.employeeId } : {
          day: row.preferredDay && row.preferredDay >= today ? row.preferredDay : day,
          minute: row.arrivedAt ? soon.minute : (row.fromMinute ?? choices.settings.dayStart), employeeId: row.employeeId,
        },
        client: { id: row.clientId, name: row.clientName, phone: row.phone }, serviceId: row.serviceId, waitlistId: row.id, notes: row.comment,
      },
    });
  };
  const title = view === "week"
    ? `${shortDay(book.days[0].day, locale)} – ${shortDay(book.days.at(-1)!.day, locale)}`
    : longDay(day, locale);

  const side = (
    <>
      <Fold title={t("clinic.book.calendar")}><MiniCalendar day={day} today={today} onPick={(d) => go({ day: d })} /></Fold>
      {rights.book && (
        <>
          <Fold title={`${t("clinic.nav.waitlist")} (${waitlist.length})`}>
            <Waitlist
              rows={waitlist} today={today} onAdd={() => { setSheet(false); setOpen({ kind: "waitlist", row: null }); }} onEdit={(row) => { setSheet(false); setOpen({ kind: "waitlist", row }); }}
              onBook={(row) => convert(row, null, null)} onDrag={setWaiting}
            />
          </Fold>
          <Fold title={t("clinic.book.moveTitle")}>
            <div
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (moving) setParked({ ...moving, byTap: false }); }}
              className="m-2 mt-1 flex min-h-16 items-center justify-center border-2 border-dashed border-faint p-2 text-sm text-faint"
            >
              {parked ? (
                <div
                  draggable className="w-full cursor-grab rounded-sm bg-accent px-2 py-1 text-xs text-accent-contrast"
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", parked.ticketId); setMoving(parked); }}
                  onDragEnd={() => setMoving(null)}
                >
                  <p className="flex items-center justify-between gap-1"><span className="truncate font-bold">{parked.clientName ?? t("clinic.book.walkIn")}</span>
                    <button type="button" aria-label={t("clinic.book.moveStop")} title={t("clinic.book.moveStop")} className="-my-1 flex h-8 w-7 shrink-0 items-center justify-center" onClick={() => { setParked(null); setMoving(null); }}><Icon name="close" size={14} /></button>
                  </p>
                  <p className="truncate italic">{parked.service}</p>
                </div>
              ) : t("clinic.book.moveHint")}
            </div>
          </Fold>
        </>
      )}
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Strip
        end={
          <>
            {book.branches.length > 0 && (
              <select value={branchId ?? ""} onChange={(e) => go({ branch: e.target.value || null })} aria-label={t("clinic.branch.one")} className={`${filled} max-w-44`}>
                <option value="">{t("clinic.branch.all")}</option>
                {book.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
            {team.length > 1 && <PeopleFilter people={team} chosen={people} onChange={show} />}
            <select value={view} onChange={(e) => go({ view: e.target.value })} aria-label={t("clinic.book.view")} className={`${filled} sm:w-32`}>
              <option value="day">{t("clinic.book.dayView")}</option>
              <option value="week">{t("clinic.book.weekView")}</option>
              {rooms.length > 0 && <option value="rooms">{t("clinic.book.roomsView")}</option>}
            </select>
            <button type="button" className={`${iconButton} md:hidden`} aria-label={t("clinic.book.calendar")} onClick={() => setSheet(true)}><Icon name="book" /></button>
            <button type="button" className={`${iconButton} text-accent! max-md:hidden`} aria-label={t("clinic.book.print")} title={t("clinic.book.print")} onClick={() => window.print()}><Icon name="print" /></button>
          </>
        }
      >
        {rights.book && (
          <button type="button" className={create} title={t("clinic.book.key", { key: "N" })} onClick={(e) => setOpen({ kind: "book", seed: { slot: soon }, at: spotOf(e) })}>
            <Icon name="plus" size={18} /> {t("clinic.book.create")}
          </button>
        )}
        <button type="button" className={`${outline} uppercase`} title={t("clinic.book.key", { key: "T" })} onClick={() => go({ day: today })}>{t("clinic.book.today")}</button>
        <div className="flex items-center">
          <button type="button" className={iconButton} aria-label={t("clinic.book.previous")} title={t("clinic.book.key", { key: "←" })} onClick={() => go({ day: addDay(day, -step) })}><Icon name="left" /></button>
          <button type="button" className={iconButton} aria-label={t("clinic.book.next")} title={t("clinic.book.key", { key: "→" })} onClick={() => go({ day: addDay(day, step) })}><Icon name="right" /></button>
        </div>
        <h2 className="order-first w-full text-[0.9375rem] sm:order-none sm:w-auto">{title}</h2>
      </Strip>

      {(failure || moving?.byTap) && (
        <div className="flex flex-col gap-2 border-b border-rule bg-surface px-3 py-2 sm:px-5">
          {moving?.byTap && (
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-accent" role="status">
              <Icon name="drag" size={18} /> {t("clinic.book.moving", { name: moving.clientName ?? t("clinic.book.walkIn") })}
              <button type="button" className={plain} onClick={() => { setMoving(null); setParked(null); }}>{t("common.cancel")}</button>
            </p>
          )}
          {failure && (
            <div className="flex items-start gap-2">
              <div className="flex-1"><Refusal failure={failure} /></div>
              <button type="button" className={iconButton} aria-label={t("clinic.close")} onClick={() => setFailure(null)}><Icon name="close" size={18} /></button>
            </div>
          )}
        </div>
      )}

      <div className={`flex min-h-0 flex-1 ${busy ? "opacity-70" : ""}`}>
        <aside className={`relative shrink-0 bg-fill max-md:hidden print:hidden ${panel ? "w-64" : "w-4"}`}>
          <button
            type="button" onClick={() => setPanel(!panel)} aria-expanded={panel} aria-label={t("clinic.book.panel")}
            className="absolute top-3 -right-4 z-30 flex h-8 w-8 items-center justify-center rounded-full bg-fill hover:text-accent"
          >
            <Icon name={panel ? "left" : "right"} size={16} />
          </button>
          {panel && <div className="flex h-full flex-col gap-2.5 overflow-y-auto pt-2.5 pb-3">{side}</div>}
        </aside>
        <Grid
          book={shown} view={view} today={today} nowMinute={nowMinute} moving={moving}
          dayStart={choices.settings.dayStart} dayEnd={choices.settings.dayEnd} slot={choices.settings.slotMinutes}
          onSlot={(slot, at) => { setFailure(null); if (rights.book) setOpen({ kind: "book", seed: { slot }, at }); }}
          onTile={(tile, at) => { setFailure(null); setOpen({ kind: "ticket", id: tile.ticketId, at }); }}
          onBlock={(block) => setOpen({ kind: "block", block })}
          onDrag={(tile) => { if (rights.book) setMoving(tile); }}
          onDrop={(slot) => { if (!rights.book) return; if (waiting) convert(waiting, slot, null); else if (moving) drop(slot, moving); }}
        />
      </div>

      {sheet && <Dialog title={t("clinic.book.calendar")} onClose={() => setSheet(false)}><div className="flex flex-col gap-3">{side}</div></Dialog>}
      {open?.kind === "book" && (
        <BookingDialog key={JSON.stringify(open.seed.slot)} seed={open.seed} at={open.at} choices={choices} rights={rights} onClose={() => setOpen(null)} onSaved={() => setOpen(null)} />
      )}
      {open?.kind === "ticket" && (
        <TicketDialog
          ticketId={open.id} at={open.at} rights={rights} brand={brand} onClose={() => setOpen(null)} onChanged={() => router.refresh()}
          onEdit={(ticket) => setOpen({ kind: "book", seed: { slot: { day: ticket.day!, minute: ticket.start!, employeeId: null }, ticket }, at: open.at })}
          onMove={(ticket) => {
            const first = ticket.lines.find((l) => l.kind === "service")!;
            const tile = { ticketId: ticket.id, clientName: ticket.client?.name ?? null, service: first.name, employeeId: first.employeeId, offset: 0, minutes: first.minutes! };
            setMoving({ ...tile, byTap: true });
            setParked(tile);
            setOpen(null);
          }}
        />
      )}
      {open?.kind === "waitlist" && <WaitlistDialog key={open.row?.id ?? "new"} row={open.row} choices={choices} rights={rights} day={day} onClose={() => setOpen(null)} onSaved={() => setOpen(null)} />}
      {open?.kind === "block" && <BlockDialog block={open.block} canEdit={rights.book} who={(book.employees.find((e) => e.id === open.block.employeeId) ?? book.rooms.find((r) => r.id === open.block.resourceId))?.name ?? ""} onClose={() => setOpen(null)} />}
      {open?.kind === "move" && (
        <Dialog
          title={t("clinic.book.moveTitle")} onClose={() => setOpen(null)}
          footer={
            <>
              <button type="button" className={neutral} onClick={() => setOpen(null)}>{t("common.cancel")}</button>
              <button type="button" className={primary} disabled={busy} onClick={() => drop(open.slot, open.tile, true)}>{t("clinic.book.moveAnyway")}</button>
            </>
          }
        >
          <p className="mb-3">{t("clinic.book.moveTo", { name: open.tile.clientName ?? t("clinic.book.walkIn"), when: `${longDay(open.slot.day, locale)}, ${formatClock(open.slot.minute)}` })}</p>
          <Refusal failure={open.failure} />
        </Dialog>
      )}
    </div>
  );
}

function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="group bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.3)] max-md:border max-md:border-line max-md:shadow-none">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-sm text-muted pointer-fine:min-h-9">
        {title}<Icon name="down" size={16} className="text-muted transition-transform group-open:rotate-180" />
      </summary>
      {children}
    </details>
  );
}

function BlockDialog({ block, who, canEdit, onClose }: { block: BookBlock; who: string; canEdit: boolean; onClose: () => void }) {
  const t = useTranslations();
  const locale = useLocale();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const remove = (following: boolean) =>
    start(async () => {
      const result = await unblockAction({ blockId: block.id, following });
      if (result.ok) onClose();
      else setFailure(result);
    });
  return (
    <Dialog
      title={t("clinic.book.blocked")} onClose={onClose}
      footer={canEdit && !block.ticketId && (
        <>
          {block.recurring && <button type="button" className={danger} disabled={busy} onClick={() => remove(true)}>{t("clinic.book.unblockFollowing")}</button>}
          <button type="button" className={danger} disabled={busy} onClick={() => remove(false)}>{t("clinic.book.unblock")}</button>
        </>
      )}
    >
      <p className="font-medium">{block.description || t("clinic.book.blocked")}</p>
      <p className="text-muted">{who} · {longDay(block.day, locale)}, {formatClock(block.start)}–{formatClock(block.start + block.minutes)}</p>
      {block.ticketId && <p className="mt-3 text-sm">{t("clinic.book.laterDay")} <Link href={`/clinic?ticket=${block.ticketId}`} className="text-accent hover:underline">{t("clinic.book.openVisit")}</Link></p>}
      <div className="mt-3"><Refusal failure={failure} /></div>
    </Dialog>
  );
}

