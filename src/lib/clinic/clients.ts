import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  balanceEntries,
  clientAccounts,
  clientLinks,
  clientNotes,
  clientPackages,
  clientPhotos,
  clients,
  discountLevels,
  formResponses,
  historyTickets,
  loyaltyEntries,
  memberships,
  messages,
  reviews,
  tickets,
  treatmentRecords,
  waitlist,
} from "@/db/schema";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { assertListed, listedAt } from "@/lib/branches/separate";
import { today } from "@/lib/format/date";
import { lockNumberSeries } from "@/lib/stock/numbering";
import { OPEN_STATUSES } from "./enums";
import { ClinicError } from "./errors";
import type { MergeField } from "./enums";
import { creditReferral } from "./loyalty";
import { membershipsOf, runningMembership } from "./memberships";
import { normalisePhone } from "./phone";
import { repriceTicket } from "./pricing";

/** Client profiles: finding, saving and merging them. */

export type ClientInput = {
  firstName: string;
  lastName?: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  birthday?: string | null;
  category?: string | null;
  heardFrom?: string | null;
  referredBy?: string | null;
  remindBy?: "whatsapp" | "email" | "none";
  promoOptIn?: boolean;
  province?: string | null;
  postalCode?: string | null;
  gender?: string | null;
  /** Off every service or product they buy. Left out, they keep what they have. */
  serviceDiscountBps?: number;
  productDiscountBps?: number;
  discountNote?: string | null;
  /** The named discount they are in. Left out, they keep theirs; blank takes them out. */
  discountLevelId?: string | null;
  /** Rates for single categories. Left out, they keep what they have. */
  categoryDiscounts?: CategoryDiscount[];
  /** The clinic's own number for them. Left out or blank keeps or allocates one. */
  clientNumber?: string | null;
  keyDates?: Array<{ label: string; day: string }>;
};


export type CategoryDiscount = { kind: "service" | "product"; categoryId: string; bps: number };

/** One rate per category; a row with no category chosen is dropped. */
function categoryRates(list: CategoryDiscount[], check: (bps: number) => unknown) {
  const kept = list.filter((d) => d.categoryId);
  for (const d of kept) {
    if ((d.kind !== "service" && d.kind !== "product") || !/^[0-9a-f-]{36}$/iu.test(d.categoryId)) throw new ClinicError("invalid_discount");
    check(d.bps);
  }
  return [...new Map(kept.map((d) => [`${d.kind}:${d.categoryId}`, { kind: d.kind, categoryId: d.categoryId, bps: d.bps }])).values()].slice(0, 100);
}

const sameRates = (a: CategoryDiscount[], b: CategoryDiscount[]) => {
  const key = (list: CategoryDiscount[]) => list.filter((d) => d.categoryId).map((d) => `${d.kind}:${d.categoryId}:${d.bps}`).sort().join();
  return key(a) === key(b);
};

const blank = (value: string | null | undefined) => value?.trim() || null;

/** Checks and tidies what was typed. Throws a code the form can explain. */
export function parseClient(input: ClientInput) {
  const firstName = input.firstName.trim();
  if (!firstName) throw new ClinicError("client_name_required");
  const phone = blank(input.phone);
  const normal = phone ? normalisePhone(phone) : null;
  if (phone && !normal) throw new ClinicError("invalid_phone");
  const email = blank(input.email)?.toLowerCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) throw new ClinicError("invalid_email");
  const birthday = blank(input.birthday);
  if (birthday && (!/^\d{4}-\d{2}-\d{2}$/u.test(birthday) || birthday > today())) {
    throw new ClinicError("invalid_birthday");
  }
  const bps = (value: number | undefined) => {
    if (value === undefined) return undefined;
    if (!Number.isInteger(value) || value < 0 || value > 10_000) throw new ClinicError("invalid_discount");
    return value;
  };
  return {
    firstName,
    lastName: input.lastName?.trim() ?? "",
    phone: normal,
    email,
    address: blank(input.address),
    city: blank(input.city),
    birthday,
    category: blank(input.category),
    heardFrom: blank(input.heardFrom),
    referredBy: blank(input.referredBy),
    remindBy: input.remindBy ?? ("whatsapp" as const),
    promoOptIn: input.promoOptIn ?? false,
    province: blank(input.province),
    postalCode: blank(input.postalCode),
    gender: blank(input.gender),
    // Undefined leaves the column alone, for whoever may not set a price.
    serviceDiscountBps: bps(input.serviceDiscountBps),
    productDiscountBps: bps(input.productDiscountBps),
    discountNote: input.discountNote === undefined ? undefined : blank(input.discountNote),
    discountLevelId: input.discountLevelId === undefined ? undefined : blank(input.discountLevelId),
    categoryDiscounts: input.categoryDiscounts === undefined ? undefined : categoryRates(input.categoryDiscounts, bps),
    keyDates: input.keyDates === undefined ? undefined : keyDates(input.keyDates),
  };
}

function keyDates(list: Array<{ label: string; day: string }>) {
  const kept = list.map((d) => ({ label: d.label.trim().slice(0, 80), day: d.day })).filter((d) => d.label || d.day);
  if (kept.some((d) => !d.label || !/^\d{4}-\d{2}-\d{2}$/u.test(d.day))) throw new ClinicError("invalid_date");
  return kept.slice(0, 20);
}

/** Nobody is put in a discount that does not exist or was switched off. */
async function assertLevelOn(tx: Database, id: string | null | undefined) {
  if (!id) return;
  const on = /^[0-9a-f-]{36}$/iu.test(id) && (await tx.$count(discountLevels, and(eq(discountLevels.id, id), isNull(discountLevels.archivedAt))));
  if (!on) throw new ClinicError("invalid_discount");
}

/** A number typed by hand, for a clinic that brings its own card numbers. */
async function ownNumber(tx: Database, typed: string | null | undefined, client: { branchId: string; id?: string; clientNumber?: string }) {
  const number = typed?.trim().toUpperCase();
  if (!number) return null;
  if (!/^[A-Z0-9][A-Z0-9./-]{0,19}$/u.test(number)) throw new ClinicError("client_number_invalid");
  if (number === client.clientNumber) return number;
  await lockNumberSeries(tx, "clinic_client", "all");
  const taken = await tx.$count(clients, and(eq(clients.clientNumber, number), client.id ? ne(clients.id, client.id) : undefined, listedAt(clients, client.branchId)));
  if (taken > 0) throw new ClinicError("client_number_taken", { number });
  return number;
}

/** Whether a save would change what a client pays. */
export function changesDiscount(
  input: ClientInput,
  before: { serviceDiscountBps: number; productDiscountBps: number; categoryDiscounts?: CategoryDiscount[]; discountLevelId?: string | null } = { serviceDiscountBps: 0, productDiscountBps: 0 },
) {
  return (
    (input.serviceDiscountBps ?? before.serviceDiscountBps) !== before.serviceDiscountBps ||
    (input.productDiscountBps ?? before.productDiscountBps) !== before.productDiscountBps ||
    (input.discountLevelId === undefined ? false : (input.discountLevelId || null) !== (before.discountLevelId ?? null)) ||
    !sameRates(input.categoryDiscounts ?? before.categoryDiscounts ?? [], before.categoryDiscounts ?? [])
  );
}

/**
 * A client's unpaid tickets, held. Always before the client's own row, which
 * is the order closing a ticket takes them in.
 */
export async function lockOpenTickets(tx: Database, clientIds: string[]) {
  return tx
    .select({ id: tickets.id })
    .from(tickets)
    .where(and(inArray(tickets.clientId, clientIds), inArray(tickets.status, [...OPEN_STATUSES])))
    .orderBy(asc(tickets.id))
    .for("update");
}

async function nextClientNumber(tx: Database, branchId: string): Promise<string> {
  // One series for good, not one per day: a client keeps their number.
  await lockNumberSeries(tx, "clinic_client", "all");
  const [last] = await tx
    .select({ number: clients.clientNumber })
    .from(clients)
    // Numbers typed by hand are not part of the count.
    .where(and(sql`${clients.clientNumber} ~ '^P[0-9]{6}$'`, listedAt(clients, branchId)))
    .orderBy(desc(clients.clientNumber))
    .limit(1);
  return `P${String(last ? Number(last.number.slice(1)) + 1 : 1).padStart(6, "0")}`;
}

/**
 * Adds a client. The same phone number on another profile is refused unless
 * staff say it is a different person -- a family does share a phone, but a
 * duplicate profile is how somebody's allergies end up on the other one.
 */
export async function createClient(
  tx: Database,
  input: ClientInput,
  /** `branchId` is the clinic adding them, whose list they are on. */
  options: { actorId: string | null; branchId?: string; allowDuplicate?: boolean; source?: "online" | "kiosk" },
) {
  const values = parseClient(input);
  const branchId = options.branchId ?? MAIN_BRANCH_ID;
  await assertListed(tx, clients, [values.referredBy], branchId, "client_not_found");
  await assertLevelOn(tx, values.discountLevelId);
  if (values.phone && !options.allowDuplicate) {
    const [twin] = await tx
      .select({ name: clients.firstName, last: clients.lastName, number: clients.clientNumber })
      .from(clients)
      .where(and(eq(clients.phone, values.phone), isNull(clients.archivedAt), listedAt(clients, branchId)))
      .limit(1);
    if (twin) throw new ClinicError("client_phone_exists", { name: `${twin.name} ${twin.last}`.trim(), number: twin.number });
  }
  const clientNumber = (await ownNumber(tx, input.clientNumber, { branchId })) ?? (await nextClientNumber(tx, branchId));
  const [client] = await tx
    .insert(clients)
    .values({
      ...values,
      branchId,
      clientNumber,
      createdBy: options.actorId,
      source: options.actorId ? "staff" : (options.source ?? "online"),
    })
    .returning();
  if (options.actorId) await creditReferral(tx, client, options.actorId);
  return client;
}

export async function updateClient(tx: Database, clientId: string, input: ClientInput, actorId: string) {
  const values = parseClient(input);
  if (values.referredBy === clientId) values.referredBy = null;
  const open = await lockOpenTickets(tx, [clientId]);
  const [before] = await tx.select().from(clients).where(eq(clients.id, clientId)).for("update");
  if (!before) throw new ClinicError("client_not_found");
  if (values.discountLevelId !== before.discountLevelId) await assertLevelOn(tx, values.discountLevelId);
  if (values.referredBy !== before.referredBy) await assertListed(tx, clients, [values.referredBy], before.branchId, "client_not_found");
  const clientNumber = (await ownNumber(tx, input.clientNumber, before)) ?? undefined;
  const [client] = await tx
    .update(clients)
    .set({ ...values, clientNumber, updatedAt: new Date() })
    .where(and(eq(clients.id, clientId), isNull(clients.mergedInto)))
    .returning();
  if (!client) throw new ClinicError("client_not_found");
  // Appointments still to be paid pick up a change in what their client pays.
  if (changesDiscount(input, before)) for (const ticket of open) await repriceTicket(tx, ticket.id);
  await creditReferral(tx, client, actorId);
  return client;
}

/**
 * Folds one profile into another.
 *
 * What the duplicate holds -- visits, balance, packages, records -- moves to
 * the profile that stays; nothing about it changes but whose it is. Contact
 * details already on the surviving profile win unless `take` says otherwise,
 * and gaps are filled from the duplicate. The duplicate is archived and points
 * at where it went.
 */
export async function mergeClients(tx: Database, input: { keepId: string; mergeId: string; take?: readonly MergeField[] }) {
  if (input.keepId === input.mergeId) throw new ClinicError("merge_same_client");
  await lockOpenTickets(tx, [input.keepId, input.mergeId]);
  const rows = await tx
    .select()
    .from(clients)
    .where(inArray(clients.id, [input.keepId, input.mergeId]))
    .orderBy(asc(clients.id))
    .for("update");
  const keep = rows.find((r) => r.id === input.keepId);
  const gone = rows.find((r) => r.id === input.mergeId);
  if (!keep || !gone || keep.mergedInto || gone.mergedInto) throw new ClinicError("client_not_found");
  // Two clinics that keep to themselves do not fold their patients together.
  await assertListed(tx, clients, [gone.id], keep.branchId, "client_not_found");

  const running = [await runningMembership(tx, keep.id), await runningMembership(tx, gone.id)];
  // One of them has to be ended by somebody who knows which: the client is
  // paying for both.
  if (running[0] && running[1]) throw new ClinicError("merge_two_memberships");

  for (const table of [
    tickets, clientNotes, treatmentRecords, clientPhotos, balanceEntries, clientPackages, formResponses, waitlist,
    loyaltyEntries, messages, reviews, historyTickets,
  ]) {
    await tx.update(table).set({ clientId: keep.id }).where(eq(table.clientId, gone.id));
  }
  // One that lapsed without being closed off would count as a second running
  // one on the profile that stays.
  for (const id of [keep.id, gone.id]) {
    for (const m of await membershipsOf(tx, id)) {
      if (m.state === "ended" && !m.endedOn) {
        await tx.update(memberships).set({ endedOn: today() }).where(eq(memberships.id, m.id));
      }
    }
  }
  await tx.update(memberships).set({ clientId: keep.id }).where(eq(memberships.clientId, gone.id));
  await tx.update(tickets).set({ payerClientId: keep.id }).where(eq(tickets.payerClientId, gone.id));
  await tx.update(tickets).set({ referredBy: keep.id }).where(eq(tickets.referredBy, gone.id));
  // The duplicate's links and sign-in stop working rather than open the wrong
  // profile.
  await tx.update(clientLinks).set({ expiresAt: new Date() }).where(eq(clientLinks.clientId, gone.id));
  await tx.update(clientAccounts).set({ disabledAt: new Date() }).where(eq(clientAccounts.clientId, gone.id));
  await tx.update(clients).set({ referredBy: keep.id }).where(and(eq(clients.referredBy, gone.id), ne(clients.id, keep.id)));
  // Which profile a detail comes from: the one that stays, unless staff picked
  // the other, and always the one that has it when only one does.
  const from = (field: MergeField) => (input.take?.includes(field) ? [gone, keep] : [keep, gone]);
  const pick = <K extends keyof typeof keep>(field: MergeField, key: K) => {
    const [first, second] = from(field);
    return first[key] || second[key];
  };
  const home = from("address").find((c) => c.address || c.city || c.province || c.postalCode) ?? keep;
  const hasDiscount = (c: typeof keep) => c.serviceDiscountBps + c.productDiscountBps > 0 || c.categoryDiscounts.length > 0 || c.discountLevelId != null;
  const discount = from("discount").find(hasDiscount) ?? keep;
  await tx
    .update(clients)
    .set({
      firstName: from("name")[0].firstName,
      // A missing surname is filled in only for the same first name: otherwise
      // "Ayu" and "Siti Rahma" would become a person called Ayu Rahma.
      lastName: input.take?.includes("name")
        ? gone.lastName
        : keep.lastName || (keep.firstName.toLowerCase() === gone.firstName.toLowerCase() ? gone.lastName : ""),
      phone: pick("phone", "phone"),
      email: pick("email", "email"),
      address: home.address,
      city: home.city,
      birthday: pick("birthday", "birthday"),
      category: pick("category", "category"),
      heardFrom: pick("heardFrom", "heardFrom"),
      referredBy: keep.referredBy === gone.id ? null : keep.referredBy,
      province: home.province,
      postalCode: home.postalCode,
      gender: keep.gender ?? gone.gender,
      serviceDiscountBps: discount.serviceDiscountBps,
      productDiscountBps: discount.productDiscountBps,
      discountNote: discount.discountNote,
      discountLevelId: discount.discountLevelId,
      categoryDiscounts: discount.categoryDiscounts,
      keyDates: [...keep.keyDates, ...gone.keyDates.filter((d) => !keep.keyDates.some((k) => k.label === d.label && k.day === d.day))],
      referralCreditedAt: keep.referralCreditedAt ?? gone.referralCreditedAt,
      archivedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(clients.id, keep.id));
  await tx
    .update(clients)
    .set({ mergedInto: keep.id, archivedAt: new Date(), updatedAt: new Date() })
    .where(eq(clients.id, gone.id));
  return { keep, gone };
}

/** Matches a name, a phone however it was typed, an email or a client number. */
export function clientMatches(query: string): SQL | undefined {
  const text = query.trim();
  if (!text) return undefined;
  const like = `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
  const digits = text.replace(/\D/gu, "").replace(/^(62|0)/u, "");
  return or(
    ilike(sql`${clients.firstName} || ' ' || ${clients.lastName}`, like),
    ilike(clients.email, like),
    ilike(clients.clientNumber, like),
    digits.length >= 4 ? ilike(clients.phone, `%${digits}%`) : undefined,
  );
}

/** Clients on a clinic's list. */
export async function searchClients(tx: Database, query: string, branchId: string, limit = 12) {
  const match = clientMatches(query);
  return tx
    .select({
      id: clients.id,
      clientNumber: clients.clientNumber,
      firstName: clients.firstName,
      lastName: clients.lastName,
      phone: clients.phone,
      email: clients.email,
    })
    .from(clients)
    .where(and(isNull(clients.archivedAt), match, listedAt(clients, branchId)))
    .orderBy(asc(sql`lower(${clients.firstName})`), asc(sql`lower(${clients.lastName})`))
    .limit(limit);
}

/**
 * A record or signed form names a visit, and a correction names the entry it
 * corrects. Both have to be this client's: neither can be rewritten afterwards,
 * so one filed against somebody else's visit would stay there.
 */
export async function assertClientOwns(
  tx: Database,
  clientId: string,
  refs: { ticketId?: string | null; amendsId?: string | null },
) {
  if (refs.ticketId) {
    const [ticket] = await tx
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.id, refs.ticketId), eq(tickets.clientId, clientId)));
    if (!ticket) throw new ClinicError("ticket_not_found");
  }
  if (refs.amendsId) {
    const [record] = await tx
      .select({ id: treatmentRecords.id })
      .from(treatmentRecords)
      .where(and(eq(treatmentRecords.id, refs.amendsId), eq(treatmentRecords.clientId, clientId)));
    if (!record) throw new ClinicError("record_not_found");
  }
}
