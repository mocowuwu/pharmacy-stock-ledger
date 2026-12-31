import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { clients, tickets, treatmentRecords } from "@/db/schema";
import { saveAppointment } from "@/lib/clinic/book";
import { assertClientOwns, createClient } from "@/lib/clinic/clients";
import { heardFrom } from "@/lib/clinic/reporting/clients";
import { addDays, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
const ex = () => db as unknown as Executor;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(ex());
});
afterAll(() => close());

describe("what a treatment record may point at", () => {
  it("takes the client's own visit and record, and refuses somebody else's", async () => {
    const mine = await createClient(ex(), { firstName: "Ayu" }, { actorId: c.ownerId });
    const other = await createClient(ex(), { firstName: "Budi" }, { actorId: c.ownerId });
    const service = await c.service();
    const [visit] = await db.transaction((tx) =>
      saveAppointment(
        tx as unknown as Executor,
        { branchId: MAIN_BRANCH_ID, clientId: mine.id, day: addDays(today(), 1), lines: [{ serviceId: service.id, employeeId: c.dewi, startMinute: 600, durationMinutes: 60 }] },
        { id: c.ownerId, mayPrice: true },
      ),
    );
    const [record] = await db
      .insert(treatmentRecords)
      .values({ clientId: mine.id, ticketId: visit.id, treatment: "Facial", recordedBy: c.ownerId })
      .returning({ id: treatmentRecords.id });

    await expect(assertClientOwns(ex(), mine.id, { ticketId: visit.id, amendsId: record.id })).resolves.toBeUndefined();
    await expect(assertClientOwns(ex(), mine.id, {})).resolves.toBeUndefined();
    await expect(assertClientOwns(ex(), other.id, { ticketId: visit.id })).rejects.toMatchObject({ code: "ticket_not_found" });
    await expect(assertClientOwns(ex(), other.id, { amendsId: record.id })).rejects.toMatchObject({ code: "record_not_found" });
    expect(await db.$count(tickets, eq(tickets.clientId, other.id))).toBe(0);
  });
});

describe("where new clients came from", () => {
  it("counts the booking page as a source when nobody was asked", async () => {
    const web = await createClient(ex(), { firstName: "Web" }, { actorId: c.ownerId });
    const told = await createClient(ex(), { firstName: "Told", heardFrom: "Instagram" }, { actorId: c.ownerId });
    await db.update(clients).set({ source: "online" }).where(eq(clients.id, web.id));
    await db.update(clients).set({ source: "online" }).where(eq(clients.id, told.id));
    const { tables: [table] } = await heardFrom(ex(), { from: today(), to: today() });
    expect(table.rows.find((r) => typeof r[0] === "object" && r[0] !== null && "t" in r[0] && r[0].t === "clinic.dash.onlineSource")?.[1]).toBe(1);
    // What the client said wins over how the booking came in.
    expect(table.rows.find((r) => r[0] === "Instagram")?.[1]).toBe(1);
  });
});
