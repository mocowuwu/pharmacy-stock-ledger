import "server-only";

import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt, ne, or } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { getDb } from "@/db";
import { sessions, userPermissions, users } from "@/db/schema";
import { hashToken } from "./password";
import type { Grant } from "./permissions";
import { branchesFor, type OpenBranch } from "@/lib/branches/branches";

export const SESSION_COOKIE = "pharmacy_session";

/**
 * On the /login URL when a page found the cookie but no live session behind
 * it. The proxy cannot ask the database, so this is how it learns the cookie is
 * dead and must be dropped rather than honoured.
 */
export const STALE_SESSION_PARAM = "session_ended";

/** Re-extend a sliding session at most this often, to avoid a write per request. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

function ttlMs(): number {
  const hours = Number(process.env.SESSION_TTL_HOURS ?? 12);
  return (Number.isFinite(hours) && hours > 0 ? hours : 12) * 60 * 60 * 1000;
}

/**
 * Whether the session cookie is marked `secure`: exactly when the request that
 * sets it arrived over HTTPS.
 *
 * A browser refuses to store a `secure` cookie sent over plain HTTP. Deciding
 * it once for the whole server, from COOKIE_SECURE, broke the moment one
 * install answered on both: `pharmacy remote on` sets it true for the
 * Tailscale HTTPS address, but a PC on the clinic network kept using
 * http://<ip>:3000 -- sign-in showed one page, the browser had thrown the
 * cookie away, and the next click (or the app download) landed on the sign-in
 * screen again. Over HTTP the flag protects nothing, because the cookie is
 * never kept; over HTTPS it is always set.
 *
 * Next fills `x-forwarded-proto` from the socket when no proxy did, and
 * Tailscale Serve sends `https`. A client that lies about it only weakens or
 * loses its own cookie. COOKIE_SECURE is no longer read: the installer still
 * writes it, and older installs carry it, but the request knows better.
 */
export function cookieSecureFor(forwardedProto: string | null): boolean {
  const first = forwardedProto?.split(",")[0]?.trim().toLowerCase();
  return first === "https";
}

async function cookieSecure(): Promise<boolean> {
  return cookieSecureFor((await headers()).get("x-forwarded-proto"));
}

export type SessionUser = {
  id: string;
  username: string;
  fullName: string;
  isOwner: boolean;
  /** `attendee` accounts use the Confi-D app only; on the website they see the install page. */
  kind: "staff" | "attendee";
  isPharmacist: boolean;
  mustChangePassword: boolean;
  locale: "id" | "en";
  tutorialSeenAt: Date | null;
};

export type ActiveSession = {
  sessionId: string;
  user: SessionUser;
  grant: Grant;
  /**
   * The clinic they have open, and the ones they may open. With one clinic it is
   * always the main one. Read from the database on every request, so somebody
   * taken off a clinic is out of it on their next click.
   */
  branch: OpenBranch;
  branches: OpenBranch[];
};

/**
 * Issues a session. The cookie carries a 256-bit random token; only its SHA-256
 * is stored, so read access to the database yields no usable sessions.
 */
export async function createSession(
  userId: string,
  meta: {
    ip?: string | null;
    userAgent?: string | null;
    /** Opens in this clinic rather than their own, if they may: the phone they are holding stands there. */
    branchId?: string;
  } = {},
): Promise<{ token: string; expiresAt: Date }> {
  const db = await getDb();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + ttlMs());

  // Where they were last. Whether they may still open it is decided on every
  // request, in `resolveSession`, which falls back to their own clinic.
  const branchId =
    meta.branchId ??
    (await db.select({ last: users.lastBranchId }).from(users).where(eq(users.id, userId)))[0]?.last;

  await db.insert(sessions).values({
    tokenHash: hashToken(token),
    userId,
    expiresAt,
    ip: meta.ip ?? null,
    userAgent: meta.userAgent ?? null,
    branchId: branchId ?? null,
  });

  return { token, expiresAt };
}

/**
 * Resolves a token to its user and permission grant, or null.
 *
 * Permission changes take effect on the user's next request rather than their
 * next sign-in, because the grant is read here every time rather than baked
 * into the cookie.
 */
export async function resolveSession(token: string): Promise<ActiveSession | null> {
  const db = await getDb();
  const now = new Date();

  const rows = await db
    .select({
      sessionId: sessions.id,
      branchId: sessions.branchId,
      lastSeenAt: sessions.lastSeenAt,
      userId: users.id,
      username: users.username,
      fullName: users.fullName,
      isOwner: users.isOwner,
      kind: users.kind,
      isPharmacist: users.isPharmacist,
      mustChangePassword: users.mustChangePassword,
      locale: users.locale,
      tutorialSeenAt: users.tutorialSeenAt,
      status: users.status,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  // A suspended account's sessions are revoked at suspension, but this is the
  // backstop: a suspended user must never resolve, whatever the session says.
  if (row.status !== "active") return null;

  // An attendee holds nothing, whatever a row says: the DAL never writes one,
  // and this is the backstop if one was ever written by hand.
  const [granted, { branches, home }] = await Promise.all([
    row.kind === "attendee"
      ? []
      : db
          .select({ permission: userPermissions.permission })
          .from(userPermissions)
          .where(eq(userPermissions.userId, row.userId)),
    branchesFor(db, { id: row.userId, isOwner: row.isOwner }),
  ]);

  if (now.getTime() - row.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await db
      .update(sessions)
      .set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + ttlMs()) })
      .where(eq(sessions.id, row.sessionId));
  }

  return {
    sessionId: row.sessionId,
    branch: branches.find((b) => b.id === row.branchId) ?? branches.find((b) => b.id === home)!,
    branches,
    user: {
      id: row.userId,
      username: row.username,
      fullName: row.fullName,
      isOwner: row.isOwner,
      kind: row.kind,
      isPharmacist: row.isPharmacist,
      mustChangePassword: row.mustChangePassword,
      locale: row.locale,
      tutorialSeenAt: row.tutorialSeenAt,
    },
    grant: {
      isOwner: row.isOwner,
      permissions: new Set(granted.map((g) => g.permission)),
    },
  };
}

/**
 * Opens another clinic for this sign-in, and remembers it for the next one.
 * Whether they may is the caller's to have checked.
 */
export async function openBranch(sessionId: string, branchId: string): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [session] = await tx
      .update(sessions)
      .set({ branchId })
      .where(eq(sessions.id, sessionId))
      .returning({ userId: sessions.userId });
    if (session) await tx.update(users).set({ lastBranchId: branchId }).where(eq(users.id, session.userId));
  });
}

export async function revokeSession(sessionId: string): Promise<void> {
  const db = await getDb();
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
}

/** Used when suspending an account or resetting a password. */
export async function revokeAllSessions(
  userId: string,
  exceptSessionId?: string,
): Promise<void> {
  const db = await getDb();
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        // Lets a user change their own password without signing themselves out
        // of the session they are currently using.
        exceptSessionId ? ne(sessions.id, exceptSessionId) : undefined,
      ),
    );
}

/** Housekeeping for the nightly job: expired and revoked rows have no further use. */
export async function purgeDeadSessions(): Promise<number> {
  const db = await getDb();
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const deleted = await db
    .delete(sessions)
    .where(or(lt(sessions.expiresAt, cutoff), lt(sessions.revokedAt, cutoff)))
    .returning({ id: sessions.id });
  return deleted.length;
}

/* ------------------------------------------------------------------ cookies */

export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: await cookieSecure(),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

export async function readSessionCookie(): Promise<string | null> {
  const store = await cookies();
  return store.get(SESSION_COOKIE)?.value ?? null;
}
