import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { calendarEvents, calendarStaff, calendarSync, settings, tickets } from "@/db/schema";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { saveAppointment } from "@/lib/clinic/book";
import { syncCalendars } from "@/lib/clinic/calendar-sync";
import { connect, GoogleRefusal, readRobotFile, type GoogleEvent } from "@/lib/clinic/google";
import { addDays, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
let serviceId: string;
const MASTER = "klinik@example.com";
const DEWI = "dewi@example.com";

/** Google, as a map of calendars to events. */
const held = new Map<string, Map<string, GoogleEvent>>();
const refusing = new Set<string>();
let down = false;
const google: typeof connect = async () => {
  if (down) throw new TypeError("fetch failed");
  const of = (id: string) => {
    if (refusing.has(id)) throw new GoogleRefusal(404);
    return held.get(id) ?? held.set(id, new Map()).get(id)!;
  };
  return {
    put: async (id, event) => void of(id).set(event.id, event),
    remove: async (id, eventId) => void of(id).delete(eventId),
  };
};
const run = () => syncCalendars(db as unknown as Executor, google);
const titles = (id: string) => [...(held.get(id)?.values() ?? [])].map((e) => e.summary).sort();

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(db as unknown as Executor);
  await db.insert(settings).values({ id: 1, clinicEnabled: true }).onConflictDoNothing();
  serviceId = (await c.service({ name: "Peeling" })).id;
  await db.insert(calendarSync).values({ id: 1, enabled: true, robotEmail: "robot@example.com", robotKey: "k", masterCalendarId: MASTER });
  await db.insert(calendarStaff).values({ userId: c.dewi, calendarId: DEWI });
});
afterAll(async () => { await close(); });

let ticketId: string;
const book = async (firstName: string, employeeId: string, startMinute: number) => {
  const client = await c.client(firstName);
  const [row] = await db.transaction((tx) =>
    saveAppointment(tx as unknown as Executor, { branchId: MAIN_BRANCH_ID, clientId: client.id, day: addDays(today(), 3), lines: [{ serviceId, employeeId, startMinute, durationMinutes: 60 }] }, { id: c.ownerId, mayPrice: true }),
  );
  return row.id;
};

describe("the book in Google Calendar", () => {
  it("puts everything on the master and each person's own on theirs", async () => {
    ticketId = await book("Ayu", c.dewi, 600);
    await book("Budi", c.rani, 720);
    expect(await run()).toMatchObject({ written: 3, removed: 0, waiting: 0, problems: [] });
    expect(titles(MASTER)).toEqual(["Ayu · Dewi", "Budi · Rani"]);
    expect(titles(DEWI)).toEqual(["Ayu"]);
  });

  it("says nothing about the treatment unless asked to", async () => {
    await db.update(calendarSync).set({ showServices: true });
    await run();
    expect(titles(DEWI)).toEqual(["Ayu · Peeling"]);
    await db.update(calendarSync).set({ showServices: false });
    await run();
    expect(titles(DEWI)).toEqual(["Ayu"]);
  });

  it("sends nothing when nothing changed", async () => {
    expect(await run()).toMatchObject({ written: 0, removed: 0 });
  });

  it("takes a cancelled appointment off both calendars", async () => {
    await db.update(tickets).set({ status: "cancelled", endedAt: new Date() }).where(eq(tickets.id, ticketId));
    expect(await run()).toMatchObject({ removed: 2 });
    expect(titles(DEWI)).toEqual([]);
    expect(titles(MASTER)).toEqual(["Budi · Rani"]);
  });

  it("carries on past a calendar that refuses, and catches it up later", async () => {
    refusing.add(DEWI);
    await book("Citra", c.dewi, 840);
    expect(await run()).toMatchObject({ written: 1, waiting: 1, problems: [{ code: "calendar", calendar: DEWI, status: 404 }] });
    refusing.clear();
    expect(await run()).toMatchObject({ written: 1, waiting: 0, problems: [] });
    expect(titles(DEWI)).toEqual(["Citra"]);
  });

  it("keeps what is waiting while the internet is down", async () => {
    down = true;
    await book("Dina", c.dewi, 960);
    expect(await run()).toMatchObject({ written: 0, waiting: 2, problems: [{ code: "offline" }] });
    down = false;
    expect(await run()).toMatchObject({ written: 2, waiting: 0 });
  });

  it("empties a calendar that is taken off the list", async () => {
    await db.delete(calendarStaff);
    expect(await run()).toMatchObject({ removed: 2 });
    expect(titles(DEWI)).toEqual([]);
    expect(await db.select().from(calendarEvents).where(eq(calendarEvents.calendarId, DEWI))).toEqual([]);
  });

  it("does nothing while switched off", async () => {
    await db.update(calendarSync).set({ enabled: false });
    expect(await run()).toBeNull();
  });
});

describe("the robot's key", () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

  it("is read from Google's file, and nothing else is taken for one", () => {
    const file = JSON.stringify({ type: "service_account", client_email: "r@example.com", private_key: privateKey });
    expect(readRobotFile(file)).toEqual({ email: "r@example.com", key: privateKey });
    expect(readRobotFile("{}")).toBeNull();
    expect(readRobotFile(file.replace("PRIVATE", "PUBLIC"))).toBeNull();
  });

  it("signs in, and writes an event once whether or not it exists", async () => {
    const asked: string[] = [];
    const real = globalThis.fetch;
    const answers = [200, 404, 409, 200];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      asked.push(`${init.method} ${url}`);
      return new Response(JSON.stringify({ access_token: "t" }), { status: answers.shift() });
    }) as typeof fetch;
    try {
      const api = await connect({ email: "r@example.com", key: privateKey });
      await api.put(MASTER, { id: "abc12", summary: "x", start: { dateTime: "2027-01-05T03:00:00Z" }, end: { dateTime: "2027-01-05T04:00:00Z" } });
    } finally {
      globalThis.fetch = real;
    }
    expect(asked.map((line) => line.split(" ")[0])).toEqual(["POST", "PUT", "POST", "PUT"]);
  });
});
