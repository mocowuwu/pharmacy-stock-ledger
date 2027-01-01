import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db";
import { clients, clinicEmployees, users } from "@/db/schema";
import type { Database } from "@/db/client";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { upcomingBirthdays } from "@/lib/clinic/birthdays";

let db: TestDb;
let close: () => Promise<void>;
const ex = () => db as unknown as Database;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const [u] = await db.insert(users).values({ username: "owner", fullName: "Owner", passwordHash: "x", isOwner: true }).returning({ id: users.id });
  const person = (n: number, firstName: string, birthday: string | null, more: { archivedAt?: Date } = {}) =>
    ({ clientNumber: `C${n}`, firstName, birthday, createdBy: u!.id, ...more });
  await db.insert(clients).values([
    person(1, "Today", "1990-12-31"),
    person(2, "NewYear", "2000-01-02"),
    person(3, "LastDay", "1985-01-13"),
    person(4, "TooFar", "1985-01-14"),
    person(5, "Yesterday", "1985-12-30"),
    person(6, "Unknown", null),
    person(7, "Gone", "1990-12-31", { archivedAt: new Date() }),
    person(8, "Leapling", "2000-02-29"),
  ]);
  await db.insert(clinicEmployees).values({ userId: u!.id, displayName: "Dr Ayu", birthday: "1980-01-01", createdBy: u!.id });
});
afterAll(async () => close());

describe("upcoming birthdays", () => {
  it("runs across the new year, soonest first, patients and staff together", async () => {
    const found = await upcomingBirthdays(ex(), "2026-12-31", MAIN_BRANCH_ID);
    expect(found.map((b) => [b.name, b.inDays, b.turns, b.kind])).toEqual([
      ["Today", 0, 36, "client"],
      ["Dr Ayu", 1, 47, "staff"],
      ["NewYear", 2, 27, "client"],
      ["LastDay", 13, 42, "client"],
    ]);
  });

  it("keeps 29 February on the 28th in a year without one", async () => {
    const [plain] = await upcomingBirthdays(ex(), "2027-02-28", MAIN_BRANCH_ID, 1);
    expect(plain).toMatchObject({ name: "Leapling", day: "2027-02-28", turns: 27 });
    expect(await upcomingBirthdays(ex(), "2028-02-28", MAIN_BRANCH_ID, 1)).toEqual([]);
  });
});
