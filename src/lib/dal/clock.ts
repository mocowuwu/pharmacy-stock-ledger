import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { clinicEmployees } from "@/db/schema";
import type { ActiveSession } from "@/lib/auth/session";
import { loadOptions } from "@/lib/clinic/options";
import { openEntry } from "@/lib/clinic/timeclock";

/**
 * Whether the person signed in is on the clock; null for somebody not on the
 * staff list, who has no clock. It answers only about the session it is given,
 * so there is nothing here to be refused.
 *
 * `button` is whether to offer the clock. With it switched off somebody already
 * on the clock keeps it, or they could not clock out.
 */
export async function myClock(session: ActiveSession): Promise<{ since: Date | null; button: boolean } | null> {
  if (session.user.kind === "attendee") return null;
  const db = await getDb();
  const [me] = await db.select({ active: clinicEmployees.active }).from(clinicEmployees).where(eq(clinicEmployees.userId, session.user.id));
  if (!me?.active) return null;
  const since = (await openEntry(db, session.user.id))?.inAt ?? null;
  return { since, button: since != null || (await loadOptions(db, session.branch.id)).timeClock.button };
}
