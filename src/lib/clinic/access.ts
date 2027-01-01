import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { accessLevels, accessLevelUsers, userPermissions, users } from "@/db/schema";
import { cleanPermissions } from "@/lib/accounts/rules";
import { ClinicError } from "./errors";

/**
 * Named sets of permissions, shared by several people.
 *
 * What an account may do is still its own list, checked one permission at a
 * time; a level only writes that list. Saving a level rewrites it for everybody
 * on it, and changing one person by hand takes them off the level, so a level's
 * name never claims something that is not so.
 */

export type LevelInput = { id?: string | null; name: string; permissions: string[] };

async function grant(tx: Database, userId: string, permissions: readonly string[], actorId: string) {
  const keep = cleanPermissions(permissions);
  await tx.delete(userPermissions).where(eq(userPermissions.userId, userId));
  if (keep.length) await tx.insert(userPermissions).values(keep.map((permission) => ({ userId, permission, grantedBy: actorId })));
}

export async function saveAccessLevel(tx: Database, input: LevelInput, actorId: string) {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new ClinicError("name_required");
  const [taken] = await tx.select({ id: accessLevels.id }).from(accessLevels)
    .where(and(sql`lower(${accessLevels.name}) = lower(${name})`, input.id ? ne(accessLevels.id, input.id) : undefined));
  if (taken) throw new ClinicError("level_name_taken");
  const values = { name, permissions: cleanPermissions(input.permissions), updatedBy: actorId, updatedAt: new Date() };
  const [level] = input.id
    ? await tx.update(accessLevels).set(values).where(and(eq(accessLevels.id, input.id), isNull(accessLevels.archivedAt))).returning()
    : await tx.insert(accessLevels).values(values).returning();
  if (!level) throw new ClinicError("not_found");
  const on = await tx.select().from(accessLevelUsers).where(eq(accessLevelUsers.levelId, level.id));
  for (const { userId } of on) await grant(tx, userId, level.permissions, actorId);
  return { ...level, people: on.length };
}

export async function archiveAccessLevel(tx: Database, id: string, actorId: string) {
  if ((await tx.$count(accessLevelUsers, eq(accessLevelUsers.levelId, id))) > 0) throw new ClinicError("level_in_use");
  const [level] = await tx.update(accessLevels).set({ archivedAt: new Date(), updatedBy: actorId })
    .where(and(eq(accessLevels.id, id), isNull(accessLevels.archivedAt))).returning();
  if (!level) throw new ClinicError("not_found");
  return level;
}

/** Puts somebody on a level, or takes them off it: with a list of their own, or else with the permissions they have. */
export async function assignLevel(tx: Database, input: { userId: string; levelId: string | null; permissions?: string[] }, actorId: string) {
  const [user] = await tx.select({ isOwner: users.isOwner, kind: users.kind }).from(users).where(eq(users.id, input.userId)).for("update");
  if (!user || user.kind === "attendee") throw new ClinicError("employee_not_found");
  // The owner holds everything and is never listed.
  if (user.isOwner) throw new ClinicError("level_owner");
  await tx.delete(accessLevelUsers).where(eq(accessLevelUsers.userId, input.userId));
  if (!input.levelId) {
    if (input.permissions) await grant(tx, input.userId, input.permissions, actorId);
    return;
  }
  const [level] = await tx.select().from(accessLevels).where(and(eq(accessLevels.id, input.levelId), isNull(accessLevels.archivedAt)));
  if (!level) throw new ClinicError("not_found");
  await tx.insert(accessLevelUsers).values({ userId: input.userId, levelId: level.id });
  await grant(tx, input.userId, level.permissions, actorId);
}

/** Called when somebody's permissions are edited one by one. */
export async function leaveLevelIfDifferent(tx: Database, userId: string, permissions: readonly string[]) {
  const [on] = await tx.select({ permissions: accessLevels.permissions }).from(accessLevelUsers)
    .innerJoin(accessLevels, eq(accessLevels.id, accessLevelUsers.levelId)).where(eq(accessLevelUsers.userId, userId));
  if (on && [...on.permissions].sort().join() !== [...permissions].sort().join()) {
    await tx.delete(accessLevelUsers).where(eq(accessLevelUsers.userId, userId));
  }
}
