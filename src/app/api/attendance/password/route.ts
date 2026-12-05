import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { AuthEvents, recordAudit } from "@/lib/audit";
import { checkPasswordPolicy, hashPassword, verifyPassword } from "@/lib/auth/password";
import { revokeAllSessions } from "@/lib/auth/session";
import { caller, preflight, readBody, refuse, reply } from "@/lib/attendance/http";

const Body = z.object({ current: z.string().min(1).max(500), next: z.string().min(1).max(500) });

/**
 * Changing the password on the app. Attendees cannot reach the website from
 * outside the pharmacy, so a temporary password is replaced here.
 */
export async function POST(request: Request) {
  const who = await caller(request, { allowPasswordChange: true });
  if (!who.ok) return who.response;
  const input = await readBody(request, Body);
  if (!input) return refuse(request, "bad_request");
  const { user } = who.caller;

  if (!(await verifyPassword(user.passwordHash, input.current))) return refuse(request, "wrong_password");
  if (checkPasswordPolicy(input.next, { username: user.username }).length > 0 || input.next === input.current) {
    return refuse(request, "weak_password");
  }
  const db = await getDb();
  await db
    .update(users)
    .set({ passwordHash: await hashPassword(input.next), mustChangePassword: false, updatedAt: new Date() })
    .where(eq(users.id, user.id));
  await revokeAllSessions(user.id);
  await recordAudit({
    userId: user.id,
    actorLabel: user.username,
    action: AuthEvents.passwordChanged,
    entityType: "users",
    entityId: user.id,
    after: { via: "attendance_app" },
  });
  return reply(request, { ok: true });
}

export const OPTIONS = preflight;
