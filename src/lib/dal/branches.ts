import "server-only";

import { inArray, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { openBranch, type ActiveSession } from "@/lib/auth/session";
import { getDb, type Database } from "@/db";
import { BranchError, branchCard, clinicTitle, shelvesOf, type Scope } from "@/lib/branches/branches";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { assertListed, listedAt, type Listed } from "@/lib/branches/separate";
import { assertSession } from "./session";

/**
 * Which clinic somebody has open, and what that lets them reach.
 *
 * Two rules, used by everything else in this folder. **A list is of the clinic
 * that is open.** One record -- a sale, a batch, a count -- may be opened and
 * acted on in any clinic they may work at: it says itself where it belongs, and
 * switching clinics in another tab must not turn it into somebody else's. A
 * record of a clinic that is not theirs is answered as if it did not exist.
 *
 * Clients, products, services and offers follow the same two rules while the
 * clinics are kept separate (`src/lib/branches/separate.ts`): a list reads
 * `listedAt(table, session.branch.id)`, one record reads `known(session, table)`.
 */

export { BranchError };

/** Rows of any clinic this person may open. For looking up one record. */
export function mine(session: ActiveSession, column: AnyPgColumn): SQL {
  return inArray(column, session.branches.map((branch) => branch.id));
}

/** On the list of any clinic this person may open. Everything, while the clinics share one list. */
export const known = (session: ActiveSession, table: Listed): SQL => listedAt(table, session.branches.map((branch) => branch.id));

/** Refuses a record that is on no list this person may open, as if it did not exist. */
export const assertKnown = (tx: Database, session: ActiveSession, table: Listed, ids: ReadonlyArray<string | null | undefined>, code?: string) =>
  assertListed(tx, table, ids, session.branches.map((branch) => branch.id), code);

/** Batches, counts and alerts on any shelf this person may work with. */
export function onMyShelves(session: ActiveSession, column: AnyPgColumn): SQL {
  return inArray(column, shelvesOf(session.branches));
}

export function isMine(session: ActiveSession, branchId: string): boolean {
  return session.branches.some((branch) => branch.id === branchId);
}

export function isMyShelf(session: ActiveSession, shelfId: string): boolean {
  return session.branches.some((branch) => branch.shelfId === shelfId);
}

/** What a report covers when nobody has chosen: the clinic that is open. */
export const ALL_CLINICS = "all";

/**
 * What a report adds up: one clinic, or every one this person may open. An
 * address they may not see falls back to the one they have open, never to more.
 */
export function reportScope(session: ActiveSession, clinic?: string | null): Scope & { clinic: string } {
  // The owner's total is the whole business, clinics that have closed included.
  if (session.user.isOwner && (clinic === ALL_CLINICS || session.branches.length === 1)) return { clinic: ALL_CLINICS, branches: null, shelves: null };
  if (clinic === ALL_CLINICS && session.branches.length > 1) {
    return { clinic, branches: session.branches.map((b) => b.id), shelves: shelvesOf(session.branches) };
  }
  const one = session.branches.find((branch) => branch.id === clinic) ?? session.branch;
  return { clinic: one.id, branches: [one.id], shelves: [one.shelfId] };
}

/** The clinics to choose from; empty when there is nothing to choose. */
export async function clinicChoices(): Promise<{ open: string; clinics: Array<{ id: string; name: string }> }> {
  const session = await assertSession();
  return {
    open: session.branch.id,
    clinics: session.branches.length > 1 ? session.branches.map(({ id, name }) => ({ id, name })) : [],
  };
}

/** What goes at the head of a paper from one clinic: the business and which clinic of it, and where that is. */
export async function paperOf(branchId?: string) {
  const session = await assertSession();
  const card = await branchCard(await getDb(), branchId ?? session.branch.id);
  return { business: clinicTitle(card.name, card.branch), address: card.address, phone: card.phone };
}

/** The clinics a report may be about, the one it is about, and the head of its paper. `clinic` is what the address asked for. */
export async function reportPlace(clinic?: string | null) {
  const session = await assertSession();
  const several = session.branches.length > 1;
  const scope = reportScope(session, clinic);
  const all = several && scope.clinic === ALL_CLINICS;
  const card = await branchCard(await getDb(), scope.clinic === ALL_CLINICS ? MAIN_BRANCH_ID : scope.clinic);
  return {
    clinics: several ? session.branches.map(({ id, name }) => ({ id, name })) : [], clinic: several ? scope.clinic : null, all,
    business: all ? card.name : clinicTitle(card.name, card.branch), address: card.address,
  };
}

/** Opens another clinic, for this sign-in only. */
export async function switchBranch(branchId: string): Promise<void> {
  const session = await assertSession();
  if (!isMine(session, branchId)) throw new BranchError("branch_not_yours");
  await openBranch(session.sessionId, branchId);
}
