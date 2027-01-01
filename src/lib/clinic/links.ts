import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clientLinks, clients } from "@/db/schema";
import type { LinkKind } from "./enums";
import { ClinicError } from "./errors";

/**
 * Links that let one client do one thing without an account.
 *
 * The link itself is written down nowhere: only its hash is stored, and a
 * waiting message holds a placeholder until the moment it is sent. So neither
 * a backup nor the message log can open anybody's visit.
 */
export const linkHash = (token: string) => createHash("sha256").update(token).digest("hex");

const DAYS: Record<LinkKind, number> = { visit: 90, form: 60, review: 60, account: 7, session: 30, unsubscribe: 730 };

export async function createLink(
  tx: Database, input: { kind: LinkKind; clientId: string; ticketId?: string | null; formId?: string | null; days?: number },
): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await tx.insert(clientLinks).values({
    tokenHash: linkHash(token), kind: input.kind, clientId: input.clientId, ticketId: input.ticketId ?? null, formId: input.formId ?? null,
    expiresAt: new Date(Date.now() + (input.days ?? DAYS[input.kind]) * 86_400_000),
  });
  return token;
}

/** Whose link this is, following a merge to the profile that stayed. */
export async function readLink(tx: Database, token: string, kind: LinkKind) {
  if (!/^[\w-]{20,64}$/u.test(token)) throw new ClinicError("link_dead");
  const [link] = await tx
    .select()
    .from(clientLinks)
    .where(and(eq(clientLinks.tokenHash, linkHash(token)), eq(clientLinks.kind, kind), gt(clientLinks.expiresAt, new Date())));
  if (!link) throw new ClinicError("link_dead");
  let clientId = link.clientId;
  for (let hops = 0; hops < 10; hops += 1) {
    const [client] = await tx.select({ into: clients.mergedInto }).from(clients).where(eq(clients.id, clientId));
    if (!client?.into) break;
    clientId = client.into;
  }
  return { ...link, clientId };
}

export async function spendLink(tx: Database, token: string) {
  const [row] = await tx
    .update(clientLinks)
    .set({ usedAt: new Date() })
    .where(and(eq(clientLinks.tokenHash, linkHash(token)), isNull(clientLinks.usedAt)))
    .returning({ hash: clientLinks.tokenHash });
  if (!row) throw new ClinicError("link_dead");
}

export const LINK_PATH: Record<Exclude<LinkKind, "session">, string> = {
  visit: "visit", form: "form", review: "review", account: "account/join", unsubscribe: "stop",
};
