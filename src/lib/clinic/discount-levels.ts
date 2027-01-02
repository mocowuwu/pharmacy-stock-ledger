import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clients, discountLevels } from "@/db/schema";
import { lockOpenTickets } from "./clients";
import { ClinicError } from "./errors";
import { repriceTicket } from "./pricing";

/** Changes a level, and reprices what its patients have not yet paid for. */
async function change(tx: Database, id: string, values: Partial<typeof discountLevels.$inferInsert>) {
  const members = await tx.select({ id: clients.id }).from(clients).where(eq(clients.discountLevelId, id));
  const open = members.length ? await lockOpenTickets(tx, members.map((m) => m.id)) : [];
  const [level] = await tx.update(discountLevels).set(values).where(eq(discountLevels.id, id)).returning();
  if (!level) throw new ClinicError("level_not_found");
  for (const ticket of open) await repriceTicket(tx, ticket.id);
  return level;
}

async function assertFree(tx: Database, name: string, id: string | null) {
  const taken = await tx.$count(
    discountLevels,
    and(sql`lower(${discountLevels.name}) = lower(${name})`, isNull(discountLevels.archivedAt), id ? ne(discountLevels.id, id) : undefined),
  );
  if (taken) throw new ClinicError("level_name_taken");
}

export async function saveDiscountLevel(
  tx: Database,
  input: { id: string | null; name: string; serviceDiscountBps: number; productDiscountBps: number },
) {
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new ClinicError("level_name_required");
  const { serviceDiscountBps, productDiscountBps } = input;
  if ([serviceDiscountBps, productDiscountBps].some((bps) => !Number.isInteger(bps) || bps < 0 || bps > 10_000)) {
    throw new ClinicError("invalid_discount");
  }
  await assertFree(tx, name, input.id);
  const values = { name, serviceDiscountBps, productDiscountBps };
  if (input.id) return change(tx, input.id, values);
  const [level] = await tx.insert(discountLevels).values(values).returning();
  return level;
}

export async function switchDiscountLevel(tx: Database, id: string, off: boolean) {
  if (!off) {
    const [level] = await tx.select({ name: discountLevels.name }).from(discountLevels).where(inArray(discountLevels.id, [id]));
    if (level) await assertFree(tx, level.name, id);
  }
  return change(tx, id, { archivedAt: off ? new Date() : null });
}
