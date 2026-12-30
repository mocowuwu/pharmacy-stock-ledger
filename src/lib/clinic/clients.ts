import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  balanceEntries,
  clientNotes,
  clientPackages,
  clientPhotos,
  clients,
  formResponses,
  tickets,
  treatmentRecords,
  waitlist,
} from "@/db/schema";
import { today } from "@/lib/format/date";
import { lockNumberSeries } from "@/lib/stock/numbering";
import { ClinicError } from "./errors";
import { normalisePhone } from "./phone";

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
  };
}

async function nextClientNumber(tx: Database): Promise<string> {
  // One series for good, not one per day: a client keeps their number.
  await lockNumberSeries(tx, "clinic_client", "all");
  const [last] = await tx
    .select({ number: clients.clientNumber })
    .from(clients)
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
  options: { actorId: string | null; allowDuplicate?: boolean },
) {
  const values = parseClient(input);
  if (values.phone && !options.allowDuplicate) {
    const [twin] = await tx
      .select({ name: clients.firstName, last: clients.lastName, number: clients.clientNumber })
      .from(clients)
      .where(and(eq(clients.phone, values.phone), isNull(clients.archivedAt)))
      .limit(1);
    if (twin) throw new ClinicError("client_phone_exists", { name: `${twin.name} ${twin.last}`.trim(), number: twin.number });
  }
  const clientNumber = await nextClientNumber(tx);
  const [client] = await tx
    .insert(clients)
    .values({
      ...values,
      clientNumber,
      createdBy: options.actorId,
      source: options.actorId ? "staff" : "online",
    })
    .returning();
  return client;
}

export async function updateClient(tx: Database, clientId: string, input: ClientInput) {
  const values = parseClient(input);
  if (values.referredBy === clientId) values.referredBy = null;
  const [client] = await tx
    .update(clients)
    .set({ ...values, updatedAt: new Date() })
    .where(and(eq(clients.id, clientId), isNull(clients.mergedInto)))
    .returning();
  if (!client) throw new ClinicError("client_not_found");
  return client;
}

/**
 * Folds one profile into another.
 *
 * What the duplicate holds -- visits, balance, packages, records -- moves to
 * the profile that stays; nothing about it changes but whose it is. Contact
 * details already on the surviving profile win, and gaps are filled from the
 * duplicate. The duplicate is archived and points at where it went.
 */
export async function mergeClients(tx: Database, input: { keepId: string; mergeId: string }) {
  if (input.keepId === input.mergeId) throw new ClinicError("merge_same_client");
  const rows = await tx
    .select()
    .from(clients)
    .where(inArray(clients.id, [input.keepId, input.mergeId]))
    .orderBy(asc(clients.id))
    .for("update");
  const keep = rows.find((r) => r.id === input.keepId);
  const gone = rows.find((r) => r.id === input.mergeId);
  if (!keep || !gone || keep.mergedInto || gone.mergedInto) throw new ClinicError("client_not_found");

  for (const table of [
    tickets, clientNotes, treatmentRecords, clientPhotos, balanceEntries, clientPackages, formResponses, waitlist,
  ]) {
    await tx.update(table).set({ clientId: keep.id }).where(eq(table.clientId, gone.id));
  }
  await tx.update(clients).set({ referredBy: keep.id }).where(and(eq(clients.referredBy, gone.id), ne(clients.id, keep.id)));
  await tx
    .update(clients)
    .set({
      lastName: keep.lastName || gone.lastName,
      phone: keep.phone ?? gone.phone,
      email: keep.email ?? gone.email,
      address: keep.address ?? gone.address,
      city: keep.city ?? gone.city,
      birthday: keep.birthday ?? gone.birthday,
      category: keep.category ?? gone.category,
      heardFrom: keep.heardFrom ?? gone.heardFrom,
      referredBy: keep.referredBy === gone.id ? null : keep.referredBy,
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

export async function searchClients(tx: Database, query: string, limit = 12) {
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
    .where(and(isNull(clients.archivedAt), match))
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
