"use server";

import { redirect } from "next/navigation";
import { BranchError, switchBranch } from "@/lib/dal/branches";
import { getCurrentSession } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { clearSessionCookie, revokeSession } from "@/lib/auth/session";
import { AuthEvents, recordAudit } from "@/lib/audit";

export async function signOut() {
  const session = await getCurrentSession();
  if (session) {
    await revokeSession(session.sessionId);
    await recordAudit({
      action: AuthEvents.signedOut,
      userId: session.user.id,
      actorLabel: session.user.username,
    });
  }
  await clearSessionCookie();
  redirect("/login");
}

/** Opens another of the clinics this account may work at. False when it may not. */
export async function switchClinic(branchId: string): Promise<boolean> {
  if (!isUuid(branchId)) return false;
  try {
    await switchBranch(branchId);
    return true;
  } catch (error) {
    if (error instanceof BranchError) return false;
    throw error;
  }
}
