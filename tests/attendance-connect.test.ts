import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { attendanceClinics, attendanceProfiles, attendanceSchedules, clinicEmployees, clinicShifts, settings, users } from "@/db/schema";
import { suggestStaff } from "@/lib/attendance/match";
import type { ActiveSession } from "@/lib/auth/session";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { createAttendee, unlinkedAttendees } from "@/lib/dal/attendance";
import type { Executor } from "@/lib/stock/ledger";

const here = vi.hoisted(() => ({ db: null as unknown, who: null as unknown }));
vi.mock("@/db", async (original) => ({ ...(await original<typeof import("@/db")>()), getDb: async () => here.db }));
vi.mock("@/lib/auth/session", async (original) => ({
  ...(await original<typeof import("@/lib/auth/session")>()),
  readSessionCookie: async () => "token",
  resolveSession: async () => here.who,
}));

describe("matching names", () => {
  const staff = [{ id: "s1", name: "Dewi  Lestari" }, { id: "s2", name: "Budi" }, { id: "s3", name: "budi" }];
  it("suggests the one staff member of the same name, and never guesses between two", () => {
    const found = suggestStaff([{ id: "a", fullName: " dewi lestari " }, { id: "b", fullName: "Budi" }], staff);
    expect([...found]).toEqual([["a", "s1"]]);
  });
  it("suggests nothing when two accounts share the name", () => {
    expect(suggestStaff([{ id: "a", fullName: "Dewi Lestari" }, { id: "b", fullName: "Dewi Lestari" }], staff).size).toBe(0);
  });
});

describe("connecting attendance accounts to staff", () => {
  let db: TestDb;
  let close: () => Promise<void>;
  let ownerId: string;
  let place: string;
  const main = { id: MAIN_BRANCH_ID, name: "", shelfId: MAIN_BRANCH_ID };

  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    here.db = db;
    ({ ownerId } = await seedClinic(db as unknown as Executor));
    await db.insert(settings).values({ id: 1, clinicEnabled: true }).onConflictDoNothing();
    [{ id: place }] = await db
      .insert(attendanceClinics)
      .values({ name: "Pusat", latitude: -8.6, longitude: 115.2, timezone: "Asia/Makassar", createdBy: ownerId })
      .returning({ id: attendanceClinics.id });
  });
  afterAll(async () => { await close(); });
  beforeEach(() => {
    here.who = {
      branch: main, branches: [main], sessionId: "s", grant: { isOwner: true, permissions: new Set() },
      user: { id: ownerId, username: "x", fullName: "X", isOwner: true, kind: "staff", mustChangePassword: false, locale: "id" },
    } as unknown as ActiveSession;
  });

  const make = (username: string, staff?: string) =>
    createAttendee({ username, fullName: username, locale: "id", clinicId: place, graceMinutes: "", password: "", mustChange: false, staff });
  const linkOf = async (userId: string) =>
    (await db.select().from(attendanceProfiles).where(eq(attendanceProfiles.userId, userId)))[0].employeeId;

  it("puts every new account on the staff list from the start", async () => {
    const { userId } = await make("sari");
    expect(await linkOf(userId)).toBe(userId);
    expect(await db.$count(clinicEmployees, eq(clinicEmployees.userId, userId))).toBe(1);
    expect((await unlinkedAttendees()).people.map((p) => p.id)).not.toContain(userId);
  });

  it("makes no account when the staff member is already taken", async () => {
    const taken = (await db.select().from(clinicEmployees)).find((e) => e.displayName === "sari")!.userId;
    await expect(make("komang", taken)).rejects.toMatchObject({ code: "employee_taken" });
    expect(await db.$count(users, eq(users.username, "komang"))).toBe(0);
  });

  it("makes staff of the accounts from before, keeping their week, and leaves the doubtful ones", async () => {
    const old = async (username: string, fullName: string) => {
      const [{ id }] = await db.insert(users).values({ username, fullName, passwordHash: "x", kind: "attendee", createdBy: ownerId }).returning({ id: users.id });
      await db.insert(attendanceProfiles).values({ userId: id, clinicId: place, createdBy: ownerId });
      return id;
    };
    const plain = await old("made", "Made");
    const namesake = await old("sari2", "Sari");
    const night = await old("wira", "Wira");
    // Sari's staff record is free again, so a second Sari could be the same person.
    await db.update(attendanceProfiles).set({ employeeId: null }).where(eq(attendanceProfiles.employeeId, (await db.select().from(clinicEmployees)).find((e) => e.displayName === "sari")!.userId));
    await db.insert(attendanceSchedules).values([
      { clinicId: place, weekday: 1, startMinute: 540, endMinute: 1020, updatedBy: ownerId },
      { userId: plain, weekday: 1, startMinute: 600, endMinute: 900, updatedBy: ownerId },
      { userId: night, weekday: 2, startMinute: 1320, endMinute: 360, updatedBy: ownerId },
    ]);

    await db.execute(sql.raw(readFileSync("drizzle/0022_attendees_on_staff.sql", "utf8")));

    expect(await linkOf(plain)).toBe(plain);
    expect(await db.select().from(clinicShifts).where(eq(clinicShifts.userId, plain))).toMatchObject([{ weekday: 1, startMinute: 600, endMinute: 900 }]);
    expect(await linkOf(namesake)).toBeNull();
    expect(await linkOf(night)).toBeNull();
  });
});
