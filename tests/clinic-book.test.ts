import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, violatedConstraint, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { clients, clinicSettings, services, ticketLines, ticketLog, tickets, timeBlocks, waitlist } from "@/db/schema";
import {
  checkIn, decideRequest, loadSettings, moveAppointment, removeTimeBlock, saveAppointment, saveTimeBlock,
  type BookingInput,
} from "@/lib/clinic/book";
import { mergeClients, searchClients } from "@/lib/clinic/clients";
import { saveShiftDay } from "@/lib/clinic/catalogue";
import { endAppointment } from "@/lib/clinic/checkout";
import { bookOnline, onlineCatalogue, onlineSlots } from "@/lib/clinic/online";
import { ClinicError } from "@/lib/clinic/errors";
import { addDays, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
const ex = () => db as unknown as Executor;
const DAY = addDays(today(), 10);

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(ex());
  await loadSettings(ex(), MAIN_BRANCH_ID);
});
afterAll(async () => { await close(); });

async function refusal(run: Promise<unknown>): Promise<ClinicError> {
  try { await run; } catch (error) {
    if (error instanceof ClinicError) return error;
    throw error;
  }
  throw new Error("Expected a refusal.");
}
const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));

async function book(over: Partial<BookingInput> & { serviceId: string; employeeId?: string; startMinute?: number }) {
  const { serviceId, employeeId, startMinute, ...rest } = over;
  const clientId = rest.clientId ?? (await c.client("Sari")).id;
  return inTx((tx) =>
    saveAppointment(
      tx,
      {
        branchId: MAIN_BRANCH_ID, day: DAY,
        lines: [{ serviceId, employeeId: employeeId ?? c.dewi, startMinute: startMinute ?? 600, durationMinutes: 60 }],
        ...rest, clientId,
      },
      { id: c.ownerId },
    ),
  );
}

describe("booking", () => {
  it("books, numbers and logs an appointment", async () => {
    const service = await c.service({ depositMode: "percent", depositValue: 5_000 });
    const [saved] = await book({ serviceId: service.id });
    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, saved.id));
    expect(ticket).toMatchObject({ status: "scheduled", source: "staff", depositRequired: 150_000, createdBy: c.ownerId });
    expect(ticket.ticketNumber).toMatch(/^K\d{6}-\d{4}$/u);
    const log = await db.select().from(ticketLog).where(eq(ticketLog.ticketId, saved.id));
    expect(log.map((l) => l.action)).toEqual(["booked"]);
  });

  it("warns about an overlap, and books it once staff accept", async () => {
    const service = await c.service();
    const over = { serviceId: service.id, day: addDays(today(), 11) };
    await book(over);
    const warned = await refusal(book({ ...over, startMinute: 630 }));
    expect(warned.code).toBe("booking_warnings");
    expect(warned.issues).toEqual([expect.objectContaining({ rule: "overlap", subject: "Dewi" })]);
    await expect(book({ ...over, startMinute: 630, acceptWarnings: true })).resolves.toHaveLength(1);
  });

  it("never lets a blocking rule be accepted away", async () => {
    const service = await c.service({ employeeIds: [c.rani] });
    const refused = await refusal(book({ serviceId: service.id, day: addDays(today(), 12), acceptWarnings: true }));
    expect(refused.code).toBe("booking_blocked");
    expect(refused.issues?.[0].rule).toBe("limitation");
  });

  it("gives each booking a free room and says when there is none", async () => {
    const rooms = [await c.room("Ruang 1"), await c.room("Ruang 2")];
    const service = await c.service({ resourceIds: rooms.map((r) => r.id) });
    const day = addDays(today(), 13);
    const [a] = await book({ serviceId: service.id, day });
    const [b] = await book({ serviceId: service.id, day, employeeId: c.rani });
    const used = await db.select({ r: ticketLines.resourceId }).from(ticketLines)
      .where(sql`${ticketLines.ticketId} in (${a.id}, ${b.id})`);
    expect(new Set(used.map((u) => u.r)).size).toBe(2);
    const third = await refusal(book({ serviceId: service.id, day, employeeId: c.rani, startMinute: 630 }));
    expect(third.issues?.map((i) => i.rule).sort()).toEqual(["overlap", "resource"]);
  });

  it("books every visit of a recurrence or none", async () => {
    const service = await c.service();
    const first = addDays(today(), 20);
    await saveShiftDay(ex(), { userId: c.dewi, day: addDays(first, 7), hours: null, reason: "Cuti" }, c.ownerId);
    const recurrence = { frequency: "weekly" as const, interval: 1, weekdays: [], until: addDays(first, 14) };
    const before = await db.$count(tickets);
    const refused = await refusal(book({ serviceId: service.id, day: first, recurrence }));
    expect(refused.issues).toEqual([expect.objectContaining({ rule: "notWorking", day: addDays(first, 7) })]);
    expect(await db.$count(tickets)).toBe(before);
    expect(await book({ serviceId: service.id, day: first, recurrence, acceptWarnings: true })).toHaveLength(3);
  });

  it("keeps the agreed price when the service's price goes up", async () => {
    const service = await c.service({ price: 200_000 });
    const day = addDays(today(), 30);
    const [saved] = await book({ serviceId: service.id, day });
    await db.execute(sql`update clinic.services set price = 900000 where id = ${service.id}`);
    await inTx((tx) => moveAppointment(tx, { ticketId: saved.id, day, startMinute: 720 }, { id: c.ownerId }));
    const [line] = await db.select().from(ticketLines).where(eq(ticketLines.ticketId, saved.id));
    expect(line.unitPrice).toBe(200_000);
  });

  it("refuses a typed price from someone who may not set one", async () => {
    const service = await c.service();
    const client = await c.client("Tono");
    const refused = await refusal(
      inTx((tx) =>
        saveAppointment(
          tx,
          { branchId: MAIN_BRANCH_ID, clientId: client.id, day: DAY, lines: [{ serviceId: service.id, employeeId: c.rani, startMinute: 900, durationMinutes: 60, unitPrice: 1 }] },
          { id: c.ownerId },
        ),
      ),
    );
    expect(refused.code).toBe("price_not_allowed");
  });

  it("moves to another person and forgets a confirmation for the old day", async () => {
    const service = await c.service();
    const day = addDays(today(), 31);
    const [saved] = await book({ serviceId: service.id, day, confirmation: "whatsapp" });
    await inTx((tx) =>
      moveAppointment(tx, { ticketId: saved.id, day: addDays(day, 1), startMinute: 600, employeeId: c.rani }, { id: c.ownerId }),
    );
    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, saved.id));
    const [line] = await db.select().from(ticketLines).where(eq(ticketLines.ticketId, saved.id));
    expect([ticket.confirmation, line.employeeId]).toEqual(["none", c.rani]);
  });

  it("takes a waiting client off the waitlist when they are booked", async () => {
    const service = await c.service();
    const client = await c.client("Wulan");
    const [entry] = await db.insert(waitlist).values({ clientId: client.id, createdBy: c.ownerId }).returning();
    const [saved] = await book({ serviceId: service.id, clientId: client.id, day: addDays(today(), 33), waitlistId: entry.id });
    const [after] = await db.select().from(waitlist).where(eq(waitlist.id, entry.id));
    expect(after).toMatchObject({ status: "booked", ticketId: saved.id });
  });

  it("holds a blocked time against bookings until the block is removed", async () => {
    const service = await c.service();
    const day = addDays(today(), 36);
    const [block] = await inTx((tx) => saveTimeBlock(tx, { employeeId: c.dewi, day, startMinute: 600, endMinute: 720 }, c.ownerId));
    expect((await refusal(book({ serviceId: service.id, day }))).code).toBe("booking_warnings");
    await inTx((tx) => removeTimeBlock(tx, { blockId: block.id }, c.ownerId));
    await expect(book({ serviceId: service.id, day })).resolves.toHaveLength(1);
  });

  it("does not edit an appointment that has ended", async () => {
    const service = await c.service();
    const [saved] = await book({ serviceId: service.id, day: addDays(today(), 35) });
    await db.update(tickets).set({ status: "cancelled", endedAt: new Date() }).where(eq(tickets.id, saved.id));
    expect((await refusal(inTx((tx) => checkIn(tx, saved.id, c.ownerId, true)))).code).toBe("ticket_not_open");
  });
});

describe("clients", () => {
  it("refuses a second profile on one phone unless told it is someone else", async () => {
    await c.client("Putri", "0813 1111 2222");
    expect((await refusal(c.client("Putri", "+62 813-1111-2222"))).code).toBe("client_phone_exists");
  });

  it("finds a client however the phone is typed", async () => {
    const found = await searchClients(ex(), "0813-1111", MAIN_BRANCH_ID);
    expect(found.map((f) => f.firstName)).toEqual(["Putri"]);
    expect(await searchClients(ex(), "%", MAIN_BRANCH_ID)).toHaveLength(0);
  });

  it("moves everything to the kept profile and leaves a trail", async () => {
    const service = await c.service();
    const keep = await c.client("Maya");
    const gone = await c.client("Maya R", "0813 9999 0000");
    const [visit] = await book({ serviceId: service.id, clientId: gone.id, day: addDays(today(), 40) });
    await inTx((tx) => mergeClients(tx, { keepId: keep.id, mergeId: gone.id }));
    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, visit.id));
    const [kept] = await db.select().from(clients).where(eq(clients.id, keep.id));
    const [old] = await db.select().from(clients).where(eq(clients.id, gone.id));
    expect(ticket.clientId).toBe(keep.id);
    expect(kept.phone).toBe("+6281399990000");
    expect(old).toMatchObject({ mergedInto: keep.id });
    expect(old.archivedAt).not.toBeNull();
  });
});

describe("the booking page", () => {
  const day = addDays(today(), 50);
  const person = { firstName: "Lia", phone: "0812 0000 1111" };
  const ask = (minute: number, serviceId: string, client: { firstName: string; phone: string } = person) =>
    inTx((tx) =>
      bookOnline(tx, { day, minute, choices: [{ serviceId, employeeId: null }], client, acceptPolicy: true }),
    );

  it("offers nothing until it is switched on", async () => {
    const service = await c.service();
    expect(await onlineCatalogue(ex(), MAIN_BRANCH_ID)).toBeNull();
    expect((await refusal(ask(600, service.id))).code).toBe("online_off");
    await db.update(clinicSettings).set({ onlineEnabled: true, onlinePolicy: "Batal 24 jam sebelumnya." });
  });

  it("holds a request's slot, never double-books, and offers what is left", async () => {
    const service = await c.service({ employeeIds: [c.dewi] });
    const first = await ask(600, service.id);
    expect(first.status).toBe("requested");
    expect((await refusal(ask(630, service.id, { firstName: "Nia", phone: "081200002222" }))).code).toBe("slot_taken");
    const slots = await onlineSlots(ex(), MAIN_BRANCH_ID, day, [{ serviceId: service.id, employeeId: null }]);
    const minutes = slots.map((s) => s.minute);
    expect(minutes).toContain(660);
    expect(minutes).not.toContain(570);
    // The last hour of a shift that ends at 17:00.
    expect(Math.max(...minutes)).toBe(960);
  });

  it("never double-books even where the clinic has switched the rule off for staff", async () => {
    const service = await c.service({ employeeIds: [c.dewi] });
    await db.update(clinicSettings).set({ ruleOverlap: "off" });
    expect((await refusal(ask(600, service.id, { firstName: "Oki", phone: "081200003333" }))).code).toBe("slot_taken");
    await db.update(clinicSettings).set({ ruleOverlap: "warn" });
  });

  it("frees the slot when staff turn the request down", async () => {
    const service = await c.service({ employeeIds: [c.rani] });
    const request = await ask(600, service.id, { firstName: "Ira", phone: "081200004444" });
    await inTx((tx) => decideRequest(tx, { ticketId: request.id, approve: false }, c.ownerId));
    await expect(ask(600, service.id, { firstName: "Uli", phone: "081200005555" })).resolves.toBeTruthy();
    expect((await refusal(inTx((tx) => decideRequest(tx, { ticketId: request.id, approve: true }, c.ownerId)))).code)
      .toBe("request_decided");
  });

  it("wants the policy accepted, and keeps the wording that was", async () => {
    const service = await c.service();
    const client = { firstName: "Eka", phone: "081200006666" };
    const input = { day, minute: 780, choices: [{ serviceId: service.id, employeeId: null }], client };
    expect((await refusal(inTx((tx) => bookOnline(tx, { ...input, acceptPolicy: false })))).code).toBe("policy_not_accepted");
    const saved = await inTx((tx) => bookOnline(tx, { ...input, acceptPolicy: true }));
    const [entry] = await db.select().from(ticketLog)
      .where(and(eq(ticketLog.ticketId, saved.id), eq(ticketLog.action, "policy_accepted")));
    expect(entry.detail).toEqual({ policy: "Batal 24 jam sebelumnya." });
  });

  it("does not put a stranger's booking on a client who shares only the phone", async () => {
    const service = await c.service();
    const known = await c.client("Rina", "081277778888");
    const other = await ask(840, service.id, { firstName: "Budi", phone: "081277778888" });
    const same = await ask(900, service.id, { firstName: "rina", phone: "+62 812 7777 8888" });
    const owner = async (id: string) =>
      (await db.select({ clientId: tickets.clientId }).from(tickets).where(eq(tickets.id, id)))[0].clientId;
    expect(await owner(other.id)).not.toBe(known.id);
    expect(await owner(same.id)).toBe(known.id);
  });

  it("stops one phone number from filling the book", async () => {
    const service = await c.service();
    const client = { firstName: "Bot", phone: "081299990000" };
    const far = addDays(today(), 51);
    const go = (minute: number) =>
      inTx((tx) => bookOnline(tx, { day: far, minute, choices: [{ serviceId: service.id, employeeId: null }], client, acceptPolicy: true }));
    await go(540); await go(600); await go(660);
    expect((await refusal(go(720))).code).toBe("too_many_bookings");
  });

  it("does not offer a day past the limit or inside the notice period", async () => {
    const service = await c.service();
    const choice = [{ serviceId: service.id, employeeId: null }];
    expect(await onlineSlots(ex(), MAIN_BRANCH_ID, today(), choice)).toEqual([]);
    expect((await refusal(onlineSlots(ex(), MAIN_BRANCH_ID, addDays(today(), 61), choice))).code).toBe("day_not_offered");
  });
});

describe("what the schema refuses", () => {
  it("wants a name on every staff booking", async () => {
    const name = await violatedConstraint(db.insert(tickets).values({ ticketNumber: "X-1", source: "staff" }));
    expect(name).toBe("clinic_tickets_staff_named");
  });

  it("keeps the demo reset from taking clients' bills with it", async () => {
    // `resetDemoData` truncates these with CASCADE, which follows foreign keys.
    const { rows } = await db.execute<{ child: string }>(sql`
      select distinct child.relname as child
        from pg_constraint con
        join pg_class child on child.oid = con.conrelid
        join pg_namespace ns on ns.oid = child.relnamespace
        join pg_class parent on parent.oid = con.confrelid
        join pg_namespace pns on pns.oid = parent.relnamespace
       where con.contype = 'f' and ns.nspname = 'clinic' and pns.nspname = 'public'
         and parent.relname <> 'users'`);
    expect(rows.map((r) => r.child)).toEqual(["service_consumables"]);
  });
});

describe("a treatment over several days", () => {
  const on = (n: number) => addDays(today(), 60 + n);
  const holds = (ticketId: string) =>
    db.select({ start: timeBlocks.startsAt, who: timeBlocks.employeeId, room: timeBlocks.resourceId, text: timeBlocks.description }).from(timeBlocks)
      .where(and(eq(timeBlocks.ticketId, ticketId), sql`${timeBlocks.removedAt} is null`)).orderBy(timeBlocks.startsAt);

  it("holds the person and the room on each day, and gives them back when it is cancelled", async () => {
    const room = await c.room("Ruang laser");
    const service = await c.service({ days: 3, resourceIds: [room.id] });
    const other = await c.service({ resourceIds: [room.id] });
    const [saved] = await book({ serviceId: service.id, day: on(0) });
    const kept = await holds(saved.id);
    expect(kept).toHaveLength(4);
    expect(kept.filter((k) => k.who === c.dewi)).toHaveLength(2);
    expect(kept.filter((k) => k.room === room.id)).toHaveLength(2);
    expect(kept[0].text).toContain("2/3");
    // The third day is as taken as the first, for her and for the room.
    const clash = await refusal(book({ serviceId: other.id, day: on(2) }));
    expect(clash.code).toBe("booking_warnings");
    expect((await refusal(book({ serviceId: other.id, day: on(2), employeeId: c.rani }))).code).toBe(clash.code);

    await inTx((tx) => endAppointment(tx, { ticketId: saved.id, as: "cancelled", reason: "x", refund: "keep" }, c.ownerId));
    await expect(book({ serviceId: other.id, day: on(2) })).resolves.toHaveLength(1);
  });

  it("takes its days along when it moves, without standing in its own way", async () => {
    const service = await c.service({ days: 2 });
    const [saved] = await book({ serviceId: service.id, day: on(10) });
    await inTx((tx) => moveAppointment(tx, { ticketId: saved.id, day: on(11), startMinute: 600 }, { id: c.ownerId }));
    const kept = await holds(saved.id);
    expect(kept).toHaveLength(1);
    expect(kept[0].start.getTime() - new Date((await db.select({ at: tickets.startsAt }).from(tickets).where(eq(tickets.id, saved.id)))[0].at!).getTime()).toBe(86_400_000);
  });

  it("is refused where a later day is already taken, and when it would repeat into itself", async () => {
    const service = await c.service({ days: 2 });
    const plain = await c.service();
    await book({ serviceId: plain.id, day: on(21) });
    expect((await refusal(book({ serviceId: service.id, day: on(20) }))).code).toBe("booking_warnings");
    const weekday = new Date(`${on(30)}T00:00:00Z`).getUTCDay() || 7;
    const daily = { frequency: "weekly" as const, interval: 1, weekdays: [weekday, (weekday % 7) + 1], until: on(33) };
    expect((await refusal(book({ serviceId: service.id, day: on(30), recurrence: daily }))).code).toBe("recurrence_overlap");
  });

  it("is never offered online", async () => {
    const service = await c.service({ days: 2, onlineBookable: true });
    expect(service.onlineBookable).toBe(false);
    expect(await violatedConstraint(db.update(services).set({ onlineBookable: true }).where(eq(services.id, service.id)))).toBe("clinic_services_days");
  });
});
