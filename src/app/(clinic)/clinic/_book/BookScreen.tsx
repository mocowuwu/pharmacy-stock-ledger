"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { inputBase } from "@/components/ui";
import { addDay, formatClock } from "@/lib/attendance/schedule";
import { moveAction, unblockAction } from "../actions";
import type { Failure } from "../result";
import { Icon } from "../../_ui/icons";
import { danger, Dialog, iconButton, outline, pill, plain, Refusal } from "../../_ui/parts";
import { longDay, shortDay } from "../../_ui/time";
import { BookingDialog, type BookingSeed } from "./BookingDialog";
import { Grid } from "./Grid";
import { MiniCalendar } from "./MiniCalendar";
import { TicketDialog } from "./TicketDialog";
import { Waitlist, WaitlistDialog } from "./Waitlist";
import type { Book, BookBlock, BookingChoices, BookRights, MovingTile, Slot, WaitlistRow } from "./shared";

type Open =
  | { kind: "book"; seed: BookingSeed }
  | { kind: "ticket"; id: string }
  | { kind: "block"; block: BookBlock }
  | { kind: "waitlist" }
  | { kind: "move"; tile: MovingTile; slot: Slot; failure: Failure }
  | null;

export function BookScreen({ book, choices, waitlist, rights, day, view, employeeId, today, nowMinute, brand, bookFor }: {
  book: Book;
  choices: BookingChoices;
  waitlist: WaitlistRow[];
  rights: BookRights & { requests: boolean };
  day: string;
  view: "day" | "week";
  employeeId: string | null;
  today: string;
  nowMinute: number;
  brand: string;
  /** A client to open the booking form for, when a profile sent us here. */
  bookFor: BookingSeed["client"] | null;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const soon: Slot = { day, minute: day === today ? Math.min(1425, Math.ceil(nowMinute / 15) * 15) : choices.settings.dayStart, employeeId };
  const [open, setOpen] = useState<Open>(bookFor ? { kind: "book", seed: { slot: soon, client: bookFor } } : null);
  const [moving, setMoving] = useState<MovingTile | null>(null);
  const [panel, setPanel] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();

  // Two people at two desks work the same book: look again every minute.
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) router.refresh(); }, 60_000);
    return () => clearInterval(timer);
  }, [router]);

  const go = (next: { day?: string; view?: string; employee?: string | null }) => {
    const query = new URLSearchParams();
    query.set("day", next.day ?? day);
    query.set("view", next.view ?? view);
    const who = next.employee === undefined ? employeeId : next.employee;
    if (who) query.set("employee", who);
    setSheet(false);
    router.push(`/clinic?${query}`, { scroll: false });
  };
  const shown: Book = employeeId
    ? {
        ...book,
        employees: book.employees.filter((e) => e.id === employeeId),
        tiles: book.tiles.filter((x) => x.employeeId === employeeId),
        blocks: book.blocks.filter((x) => x.employeeId === employeeId),
      }
    : book;
  const step = view === "week" ? 7 : 1;

  const drop = (slot: Slot, tile: MovingTile, acceptWarnings = false) =>
    start(async () => {
      const result = await moveAction({
        ticketId: tile.ticketId, day: slot.day,
        // The line was dropped here; the visit starts that much earlier.
        startMinute: Math.max(0, slot.minute - tile.offset),
        employeeId: slot.employeeId, fromEmployeeId: tile.employeeId, acceptWarnings,
      });
      setMoving(null);
      if (result.ok) {
        setOpen(null);
        setFailure(null);
      } else if (result.code === "booking_warnings") setOpen({ kind: "move", tile, slot, failure: result });
      else { setOpen(null); setFailure(result); }
    });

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
              rows={waitlist} onAdd={() => setOpen({ kind: "waitlist" })}
              onBook={(row) => setOpen({
                kind: "book",
                seed: {
                  slot: { day: row.preferredDay && row.preferredDay >= today ? row.preferredDay : day, minute: row.fromMinute ?? choices.settings.dayStart, employeeId: row.employeeId },
                  client: { id: row.clientId, name: row.clientName, phone: row.phone }, serviceId: row.serviceId, waitlistId: row.id, notes: row.comment,
                },
              })}
            />
          </Fold>
          <Fold title={t("clinic.book.moveTitle")}>
            <div
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => e.preventDefault()}
              className="mx-3 mb-3 rounded-md border-2 border-dashed border-rule p-3 text-center text-sm text-muted"
            >
              {moving ? (
                <>
                  <p className="font-semibold text-foreground">{moving.clientName ?? t("clinic.book.walkIn")}</p>
                  <p>{moving.service}</p>
                  <button type="button" className={plain} onClick={() => setMoving(null)}>{t("common.cancel")}</button>
                </>
              ) : t("clinic.book.moveHint")}
            </div>
          </Fold>
        </>
      )}
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-rule bg-surface px-3 py-2 sm:px-5">
        {rights.book && (
          <button
            type="button" className={pill}
            onClick={() => setOpen({ kind: "book", seed: { slot: soon } })}
          >
            <Icon name="plus" size={18} /> {t("clinic.book.create")}
          </button>
        )}
        <button type="button" className={outline} onClick={() => go({ day: today })}>{t("clinic.book.today")}</button>
        <div className="flex items-center">
          <button type="button" className={iconButton} aria-label={t("clinic.book.previous")} onClick={() => go({ day: addDay(day, -step) })}><Icon name="left" /></button>
          <button type="button" className={iconButton} aria-label={t("clinic.book.next")} onClick={() => go({ day: addDay(day, step) })}><Icon name="right" /></button>
        </div>
        <h2 className="order-first w-full text-base font-semibold sm:order-none sm:w-auto">{title}</h2>
        <div className="ml-auto flex flex-wrap items-center gap-2 print:hidden">
          {book.employees.length > 1 && (
            <select
              value={employeeId ?? ""} onChange={(e) => go({ employee: e.target.value || null })} aria-label={t("clinic.book.which")}
              className={`${inputBase} max-w-44`}
            >
              <option value="">{t("clinic.book.allEmployees")}</option>
              {book.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          )}
          <select value={view} onChange={(e) => go({ view: e.target.value })} aria-label={t("clinic.book.view")} className={inputBase}>
            <option value="day">{t("clinic.book.dayView")}</option>
            <option value="week">{t("clinic.book.weekView")}</option>
          </select>
          <button type="button" className={`${iconButton} md:hidden`} aria-label={t("clinic.book.calendar")} onClick={() => setSheet(true)}><Icon name="book" /></button>
          <button type="button" className={`${iconButton} max-md:hidden`} aria-label={t("clinic.book.print")} onClick={() => window.print()}><Icon name="print" /></button>
        </div>
      </div>

      {(failure || moving?.byTap) && (
        <div className="flex flex-col gap-2 border-b border-rule bg-surface px-3 py-2 sm:px-5">
          {moving?.byTap && (
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-accent" role="status">
              <Icon name="drag" size={18} /> {t("clinic.book.moving", { name: moving.clientName ?? t("clinic.book.walkIn") })}
              <button type="button" className={plain} onClick={() => setMoving(null)}>{t("common.cancel")}</button>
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
        <aside className={`relative shrink-0 border-r border-rule bg-surface-2 max-md:hidden print:hidden ${panel ? "w-72" : "w-7"}`}>
          <button
            type="button" onClick={() => setPanel(!panel)} aria-expanded={panel} aria-label={t("clinic.book.panel")}
            className="absolute top-3 -right-3.5 z-30 flex h-7 w-7 items-center justify-center rounded-full border border-rule bg-surface text-muted shadow-[var(--shadow-card)] hover:text-accent"
          >
            <Icon name={panel ? "left" : "right"} size={16} />
          </button>
          {panel && <div className="flex h-full flex-col gap-3 overflow-y-auto p-3">{side}</div>}
        </aside>
        <Grid
          book={shown} view={view} today={today} nowMinute={nowMinute} moving={moving}
          dayStart={choices.settings.dayStart} dayEnd={choices.settings.dayEnd} slot={choices.settings.slotMinutes}
          onSlot={(slot) => { setFailure(null); if (rights.book) setOpen({ kind: "book", seed: { slot } }); }}
          onTile={(tile) => { setFailure(null); setOpen({ kind: "ticket", id: tile.ticketId }); }}
          onBlock={(block) => setOpen({ kind: "block", block })}
          onDrag={(tile) => { if (rights.book) setMoving(tile); }}
          onDrop={(slot) => { if (moving && rights.book) drop(slot, moving); }}
        />
      </div>

      {sheet && <Dialog title={t("clinic.book.calendar")} onClose={() => setSheet(false)}><div className="flex flex-col gap-3">{side}</div></Dialog>}
      {open?.kind === "book" && (
        <BookingDialog key={JSON.stringify(open.seed.slot)} seed={open.seed} choices={choices} rights={rights} onClose={() => setOpen(null)} onSaved={() => setOpen(null)} />
      )}
      {open?.kind === "ticket" && (
        <TicketDialog
          ticketId={open.id} rights={rights} brand={brand} onClose={() => setOpen(null)} onChanged={() => router.refresh()}
          onEdit={(ticket) => setOpen({ kind: "book", seed: { slot: { day: ticket.day!, minute: ticket.start!, employeeId: null }, ticket } })}
          onMove={(ticket) => {
            const first = ticket.lines.find((l) => l.kind === "service")!;
            setMoving({ ticketId: ticket.id, clientName: ticket.client?.name ?? null, service: first.name, employeeId: first.employeeId, offset: 0, minutes: first.minutes!, byTap: true });
            setOpen(null);
          }}
        />
      )}
      {open?.kind === "waitlist" && <WaitlistDialog choices={choices} rights={rights} day={day} onClose={() => setOpen(null)} onSaved={() => setOpen(null)} />}
      {open?.kind === "block" && <BlockDialog block={open.block} canEdit={rights.book} who={book.employees.find((e) => e.id === open.block.employeeId)?.name ?? ""} onClose={() => setOpen(null)} />}
      {open?.kind === "move" && (
        <Dialog
          title={t("clinic.book.moveTitle")} onClose={() => setOpen(null)}
          footer={
            <>
              <button type="button" className={plain} onClick={() => setOpen(null)}>{t("common.cancel")}</button>
              <button type="button" className={pill} disabled={busy} onClick={() => drop(open.slot, open.tile, true)}>{t("clinic.book.moveAnyway")}</button>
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
    <details open className="group rounded-lg border border-rule bg-surface">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-sm font-semibold">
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
      footer={canEdit && (
        <>
          {block.recurring && <button type="button" className={danger} disabled={busy} onClick={() => remove(true)}>{t("clinic.book.unblockFollowing")}</button>}
          <button type="button" className={danger} disabled={busy} onClick={() => remove(false)}>{t("clinic.book.unblock")}</button>
        </>
      )}
    >
      <p className="font-medium">{block.description || t("clinic.book.blocked")}</p>
      <p className="text-muted">{who} · {longDay(block.day, locale)}, {formatClock(block.start)}–{formatClock(block.start + block.minutes)}</p>
      <div className="mt-3"><Refusal failure={failure} /></div>
    </Dialog>
  );
}

