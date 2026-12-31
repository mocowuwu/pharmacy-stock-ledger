import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { branches, branchUsers, users } from "@/db/schema";
import { ClinicError } from "@/lib/clinic/errors";
import { MAIN_BRANCH_ID } from "./ids";

/**
 * Who may open which clinic.
 *
 * It is an account's reach, so it follows the rules accounts do: it takes the
 * right to manage users, never touches the owner, and nobody widens their own.
 * And nobody hands out a clinic they cannot open themselves.
 */

export type Giver = { id: string; isOwner: boolean; /** The clinics they may open. */ branches: readonly string[] };

const namedBy = (tx: Database, userId: string) =>
  tx.select({ id: branchUsers.branchId }).from(branchUsers).where(eq(branchUsers.userId, userId)).then((rows) => rows.map((r) => r.id));

/** Replaces the clinics somebody may open. The ones the giver cannot see stay as they are, and so do closed ones: they count again if the clinic reopens. */
export async function setUserBranches(tx: Database, input: { userId: string; branchIds: readonly string[] }, giver: Giver) {
  const [person] = await tx.select({ isOwner: users.isOwner, kind: users.kind }).from(users).where(eq(users.id, input.userId)).for("update");
  if (!person || person.kind === "attendee") throw new ClinicError("employee_not_found");
  if (person.isOwner) throw new ClinicError("owner_everywhere");
  if (input.userId === giver.id && !giver.isOwner) throw new ClinicError("own_clinics");
  const known = new Set((await tx.select({ id: branches.id }).from(branches).where(isNull(branches.archivedAt))).map((b) => b.id));
  const reach = (id: string) => giver.isOwner || giver.branches.includes(id);

  const named = await namedBy(tx, input.userId);
  const now = named.length ? named : [MAIN_BRANCH_ID];
  const closed = now.filter((id) => !known.has(id));
  const wanted = [...new Set(input.branchIds)].filter((id) => !closed.includes(id));
  if (wanted.some((id) => !known.has(id))) throw new ClinicError("branch_not_found");
  if (wanted.some((id) => !reach(id) && !now.includes(id))) throw new ClinicError("branch_not_found");
  const next = [...new Set([...wanted.filter(reach), ...now.filter((id) => known.has(id) && !reach(id))])];
  // With none at all they would fall back to the main clinic, which is not "none".
  if (next.length === 0) throw new ClinicError("clinic_needed");
  await tx.delete(branchUsers).where(eq(branchUsers.userId, input.userId));
  const after = [...next, ...closed];
  await tx.insert(branchUsers).values(after.map((branchId) => ({ userId: input.userId, branchId })));
  return { before: now, after };
}

/**
 * Lets somebody into a clinic they are going to work at, on top of where they
 * already may. `only` is for an account that has not worked anywhere yet: it
 * gets this clinic and not the main one as well.
 */
export async function letIn(tx: Database, userId: string, branchId: string, only = false) {
  const [person] = await tx.select({ isOwner: users.isOwner }).from(users).where(eq(users.id, userId));
  if (!person || person.isOwner) return;
  const named = await namedBy(tx, userId);
  if (named.includes(branchId) || (named.length === 0 && branchId === MAIN_BRANCH_ID)) return;
  const add = named.length === 0 && !only ? [MAIN_BRANCH_ID, branchId] : [branchId];
  await tx.insert(branchUsers).values(add.map((id) => ({ userId, branchId: id }))).onConflictDoNothing();
}

/** People with nowhere else to work: closing the clinic would drop them into the main one. */
export async function onlyAt(tx: Database, branchId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(branchUsers)
    .innerJoin(users, eq(users.id, branchUsers.userId))
    .where(
      and(
        eq(branchUsers.branchId, branchId), eq(users.status, "active"), eq(users.isOwner, false),
        sql`not exists (select 1 from ${branchUsers} o join ${branches} b on b.id = o.branch_id where o.user_id = ${users.id} and o.branch_id <> ${branchId} and b.archived_at is null)`,
      ),
    );
  return row.n;
}

/** The clinics each of these people may open. Nobody listed for the owner: they open them all. */
export async function branchesOfUsers(tx: Database, userIds: readonly string[]): Promise<Map<string, string[]>> {
  if (userIds.length === 0) return new Map();
  const rows = await tx.select().from(branchUsers).where(inArray(branchUsers.userId, [...userIds]));
  const map = new Map<string, string[]>();
  for (const row of rows) map.set(row.userId, [...(map.get(row.userId) ?? []), row.branchId]);
  for (const id of userIds) if (!map.has(id)) map.set(id, [MAIN_BRANCH_ID]);
  return map;
}
