import "server-only";

import { and, asc, desc, eq, gte, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  balanceEntries,
  categories as productCategories,
  clientNotes,
  historyTickets,
  clientPhotos,
  clients,
  discountLevels,
  formResponses,
  formFiles,
  forms,
  serviceCategories,
  ticketLines,
  tickets,
  treatmentRecords,
  users,
} from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import { allBranches } from "@/lib/branches/branches";
import { listedAt } from "@/lib/branches/separate";
import { assertKnown, isMine, known } from "../branches";
import { clientBalance, redeemable } from "@/lib/clinic/checkout";
import {
  assertClientOwns,
  changesDiscount,
  clientMatches,
  createClient,
  mergeClients,
  searchClients,
  updateClient,
  type ClientInput,
} from "@/lib/clinic/clients";
import { ClinicError } from "@/lib/clinic/errors";
import type { PHOTO_KINDS } from "@/lib/clinic/enums";
import { IMAGE_MIMES, MAX_IMAGE_BYTES, sniff } from "@/lib/clinic/files";
import { takeForm, type FormAnswers, type FormFileInput } from "@/lib/clinic/answers";
import { upcomingBirthdays } from "@/lib/clinic/birthdays";
import { membershipsOf } from "@/lib/clinic/memberships";
import { addDay, instantAt } from "@/lib/attendance/schedule";
import { pharmacyTimezone, today } from "@/lib/format/date";
import { clinicRead, clinicWrite, lineNames, need } from "./write";

const nameOf = sql<string>`trim(${clients.firstName} || ' ' || ${clients.lastName})`;

export async function findClients(query: string) {
  const { db, session } = await clinicRead("clinic.view");
  return searchClients(db, query, session.branch.id);
}

/** One client, already chosen on another screen, for the booking form. */
export async function pickClient(clientId: string) {
  const { db, session } = await clinicRead("clinic.view");
  const [row] = await db
    .select({ id: clients.id, name: nameOf, phone: clients.phone })
    .from(clients)
    .where(and(eq(clients.id, clientId), isNull(clients.archivedAt), isNull(clients.mergedInto), listedAt(clients, session.branch.id)));
  return row ?? null;
}

/** Patients and staff with a birthday in the next two weeks. */
export async function listBirthdays() {
  const { db, session } = await clinicRead("clinic.clients");
  return upcomingBirthdays(db, today(), session.branch.id);
}

export const CLIENT_SORTS = ["name", "lastName", "recent", "away", "newest"] as const;
export type ClientSort = (typeof CLIENT_SORTS)[number];

/** Categories and sources already in use, and the categories a discount can name. */
export async function clientWords() {
  const { db, session } = await clinicRead("clinic.clients");
  const words = async (column: typeof clients.category | typeof clients.heardFrom) =>
    (await db.selectDistinct({ word: column }).from(clients).where(and(isNotNull(column), listedAt(clients, session.branch.id)))).map((r) => r.word!).sort((a, b) => a.localeCompare(b));
  const [categories, sources, services, products, levels] = await Promise.all([
    words(clients.category),
    words(clients.heardFrom),
    db.select({ id: serviceCategories.id, name: serviceCategories.name }).from(serviceCategories)
      .where(and(isNull(serviceCategories.archivedAt), listedAt(serviceCategories, session.branch.id)))
      .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name)),
    db.select({ id: productCategories.id, name: productCategories.name }).from(productCategories)
      .where(listedAt(productCategories, session.branch.id))
      .orderBy(asc(productCategories.sortOrder), asc(productCategories.name)),
    db.select().from(discountLevels).orderBy(asc(discountLevels.name)),
  ]);
  return {
    categories, sources, discountable: { service: services, product: products },
    levels: levels.map((l) => ({ id: l.id, name: l.name, serviceDiscountBps: l.serviceDiscountBps, productDiscountBps: l.productDiscountBps, off: l.archivedAt != null })),
  };
}

export async function listClients(input: { query?: string; archived?: boolean; page?: number; category?: string; sort?: ClientSort }) {
  const { db, session } = await clinicRead("clinic.clients");
  const size = 50;
  const where = and(
    listedAt(clients, session.branch.id),
    input.archived ? and(isNotNull(clients.archivedAt), isNull(clients.mergedInto)) : isNull(clients.archivedAt),
    clientMatches(input.query ?? ""),
    input.category ? eq(clients.category, input.category) : undefined,
  );
  const byName = [asc(sql`lower(${clients.firstName})`), asc(sql`lower(${clients.lastName})`)];
  const lastVisit = sql<string | null>`(select max(t.closed_at) from clinic.tickets t where t.client_id = "clinic"."clients"."id" and t.status = 'closed')`;
  const [rows, total] = await Promise.all([
    db
      .select({
        id: clients.id, number: clients.clientNumber, firstName: clients.firstName, lastName: clients.lastName,
        phone: clients.phone, email: clients.email, category: clients.category,
        lastVisit,
      })
      .from(clients)
      .where(where)
      .orderBy(...(input.sort === "recent" ? [sql`${lastVisit} desc nulls last`]
        // Longest since they were in: the ones to call. Never visited is not "away".
        : input.sort === "away" ? [sql`${lastVisit} asc nulls last`]
        : input.sort === "newest" ? [desc(clients.createdAt)]
        : input.sort === "lastName" ? [asc(sql`lower(${clients.lastName})`), ...byName] : byName))
      .limit(size)
      .offset(((input.page ?? 1) - 1) * size),
    db.$count(clients, where),
  ]);
  return { rows, total, pages: Math.max(1, Math.ceil(total / size)) };
}

export async function readClient(clientId: string) {
  const { session, db } = await clinicRead("clinic.clients");
  const [client] = await db.select().from(clients).where(and(eq(clients.id, clientId), known(session, clients)));
  if (!client) throw new ClinicError("client_not_found");
  const records = can(session.grant, "clinic.records");
  const places = await allBranches(db);
  /** Where a visit was, said once there is more than one place. */
  const placeOf = (id: string | null) => (places.length > 1 && id ? (places.find((b) => b.id === id)?.name ?? null) : null);
  const [balance, notes, visits, sessions, referrer, entries, stats, member, bought, sent, before] = await Promise.all([
    clientBalance(db, clientId),
    db
      .select({ id: clientNotes.id, body: clientNotes.body, popup: clientNotes.popup, createdAt: clientNotes.createdAt, by: users.fullName })
      .from(clientNotes)
      .innerJoin(users, eq(users.id, clientNotes.createdBy))
      .where(and(eq(clientNotes.clientId, clientId), isNull(clientNotes.removedAt)))
      .orderBy(desc(clientNotes.createdAt)),
    db
      .select({
        id: tickets.id, number: tickets.ticketNumber, status: tickets.status, startsAt: tickets.startsAt, branchId: tickets.branchId,
        createdAt: tickets.createdAt, total: tickets.total,
        services: lineNames,
        employees: sql<string | null>`(select string_agg(distinct e.display_name, ', ') from clinic.ticket_lines l join clinic.employees e on e.user_id = l.employee_id where l.ticket_id = "clinic"."tickets"."id")`,
      })
      .from(tickets)
      .where(eq(tickets.clientId, clientId))
      .orderBy(desc(sql`coalesce(${tickets.startsAt}, ${tickets.createdAt})`))
      .limit(100),
    redeemable(db, clientId),
    client.referredBy
      ? db.select({ id: clients.id, name: nameOf }).from(clients).where(eq(clients.id, client.referredBy))
      : Promise.resolve([]),
    db
      .select({
        id: balanceEntries.id, delta: balanceEntries.delta, kind: balanceEntries.kind, comment: balanceEntries.comment,
        createdAt: balanceEntries.createdAt, by: users.fullName, ticket: tickets.ticketNumber, ticketId: tickets.id, branchId: tickets.branchId,
      })
      .from(balanceEntries)
      .innerJoin(users, eq(users.id, balanceEntries.createdBy))
      .leftJoin(tickets, eq(tickets.id, balanceEntries.ticketId))
      .where(eq(balanceEntries.clientId, clientId))
      .orderBy(desc(balanceEntries.createdAt))
      .limit(200),
    db
      .select({
        visits: sql<number>`count(*) filter (where ${tickets.status} = 'closed')::int`,
        noShows: sql<number>`count(*) filter (where ${tickets.status} = 'no_show')::int`,
        cancelled: sql<number>`count(*) filter (where ${tickets.status} = 'cancelled')::int`,
        spent: sql<string>`coalesce(sum(${tickets.servicesTotal} + ${tickets.productsTotal}) filter (where ${tickets.status} = 'closed'), 0)`,
        first: sql<string | null>`min(${tickets.closedAt}) filter (where ${tickets.status} = 'closed')`,
        last: sql<string | null>`max(${tickets.closedAt}) filter (where ${tickets.status} = 'closed')`,
      })
      .from(tickets)
      .where(eq(tickets.clientId, clientId)),
    membershipsOf(db, clientId),
    // Products and packages on closed tickets: what somebody asks for again.
    db
      .select({
        id: ticketLines.id, name: ticketLines.name, kind: ticketLines.kind, qty: ticketLines.qty, unitPrice: ticketLines.unitPrice,
        discount: ticketLines.discount, closedAt: tickets.closedAt, ticketId: tickets.id, ticket: tickets.ticketNumber, branchId: tickets.branchId,
      })
      .from(ticketLines)
      .innerJoin(tickets, eq(tickets.id, ticketLines.ticketId))
      .where(and(eq(tickets.clientId, clientId), eq(tickets.status, "closed"), ne(ticketLines.kind, "service"), ne(ticketLines.kind, "credit")))
      .orderBy(desc(tickets.closedAt))
      .limit(200),
    db
      .select({ id: clients.id, name: nameOf, createdAt: clients.createdAt, creditedAt: clients.referralCreditedAt })
      .from(clients)
      .where(and(eq(clients.referredBy, clientId), isNull(clients.mergedInto)))
      .orderBy(desc(clients.createdAt)),
    // Tickets from before this system. Told, never linked: there is no ticket here to open.
    db
      .select({
        id: historyTickets.id, number: historyTickets.number, day: historyTickets.day, total: historyTickets.total,
        services: sql<string | null>`(select string_agg(l.name, ', ' order by l.position) from clinic.history_lines l where l.ticket_id = "clinic"."history_tickets"."id" and l.kind = 'service')`,
        products: sql<string | null>`(select string_agg(l.qty || ' × ' || l.name, ', ' order by l.position) from clinic.history_lines l where l.ticket_id = "clinic"."history_tickets"."id" and l.kind = 'product')`,
        employees: sql<string | null>`(select string_agg(distinct l.staff_name, ', ') from clinic.history_lines l where l.ticket_id = "clinic"."history_tickets"."id")`,
        all: sql<number>`count(*) over ()::int`,
      })
      .from(historyTickets)
      .where(eq(historyTickets.clientId, clientId))
      .orderBy(desc(historyTickets.day), desc(historyTickets.number))
      .limit(200),
  ]);
  // Health data is fetched only for someone who may read it, not hidden after.
  const health = records
    ? {
        records: await db
          .select({
            id: treatmentRecords.id, amendsId: treatmentRecords.amendsId, complaint: treatmentRecords.complaint,
            findings: treatmentRecords.findings, diagnosis: treatmentRecords.diagnosis,
            diagnosisCode: treatmentRecords.diagnosisCode, treatment: treatmentRecords.treatment,
            plan: treatmentRecords.plan, recordedAt: treatmentRecords.recordedAt, by: users.fullName,
            ticketId: treatmentRecords.ticketId,
          })
          .from(treatmentRecords)
          .innerJoin(users, eq(users.id, treatmentRecords.recordedBy))
          .where(eq(treatmentRecords.clientId, clientId))
          .orderBy(desc(treatmentRecords.recordedAt)),
        photos: await db
          .select({
            id: clientPhotos.id, kind: clientPhotos.kind, caption: clientPhotos.caption,
            createdAt: clientPhotos.createdAt, by: users.fullName, ticketId: clientPhotos.ticketId,
          })
          .from(clientPhotos)
          .innerJoin(users, eq(users.id, clientPhotos.createdBy))
          .where(and(eq(clientPhotos.clientId, clientId), isNull(clientPhotos.removedAt)))
          .orderBy(desc(clientPhotos.createdAt)),
        responses: await db
          .select({ id: formResponses.id, name: formResponses.formName, createdAt: formResponses.createdAt, by: users.fullName })
          .from(formResponses)
          .innerJoin(users, eq(users.id, formResponses.takenBy))
          .where(eq(formResponses.clientId, clientId))
          .orderBy(desc(formResponses.createdAt)),
      }
    : null;
  // A visit at a clinic this person does not work at is told, not opened.
  const placed = <T extends { branchId: string | null }>(rows: T[]) =>
    rows.map(({ branchId, ...row }) => ({ ...row, clinic: placeOf(branchId), opens: branchId != null && isMine(session, branchId) }));
  return {
    before,
    client, balance, notes, visits: placed(visits), sessions, entries: placed(entries), health, memberships: member, bought: placed(bought), sent,
    mayPrice: can(session.grant, "clinic.price"),
    referrer: referrer[0] ?? null,
    stats: { ...stats[0], spent: Number(stats[0].spent) },
  };
}
export type ClientProfile = Awaited<ReturnType<typeof readClient>>;

export async function saveClient(
  input: ClientInput & { id?: string | null; allowDuplicate?: boolean },
) {
  return clinicWrite(
    "clinic.clients",
    async (tx, session) => {
      await assertKnown(tx, session, clients, [input.id], "client_not_found");
      const [before] = input.id
        ? await tx
            .select({ number: clients.clientNumber, serviceDiscountBps: clients.serviceDiscountBps, productDiscountBps: clients.productDiscountBps, categoryDiscounts: clients.categoryDiscounts, discountLevelId: clients.discountLevelId })
            .from(clients)
            .where(eq(clients.id, input.id))
        : [];
      // A standing discount is a price, set by whoever may set prices.
      if (changesDiscount(input, before)) need(session, "clinic.price");
      if (input.clientNumber && input.clientNumber.trim().toUpperCase() !== before?.number) need(session, "clinic.manage");
      return input.id
        ? updateClient(tx, input.id, input, session.user.id)
        : createClient(tx, input, { actorId: session.user.id, branchId: session.branch.id, allowDuplicate: input.allowDuplicate });
    },
    (client) => ({
      action: input.id ? "client_edited" : "client_added", entityType: "clients", entityId: client.id,
      after: {
        number: client.clientNumber,
        serviceDiscountBps: client.serviceDiscountBps, productDiscountBps: client.productDiscountBps, categoryDiscounts: client.categoryDiscounts, discountLevelId: client.discountLevelId,
      },
    }),
  );
}

/** A phone number or an address put right while booking, with the rest left alone. */
export async function setClientContact(input: { clientId: string; phone: string; email: string }) {
  return clinicWrite(
    "clinic.clients",
    async (tx, session) => {
      const [row] = await tx.select().from(clients).where(and(eq(clients.id, input.clientId), known(session, clients)));
      if (!row) throw new ClinicError("client_not_found");
      return updateClient(tx, row.id, { ...row, phone: input.phone, email: input.email }, session.user.id);
    },
    (client) => ({ action: "client_edited", entityType: "clients", entityId: client.id, after: { number: client.clientNumber } }),
  );
}

/** The last few photos, for whoever may read records. */
export async function recentPhotos(clientId: string) {
  const { db, session } = await clinicRead("clinic.records");
  return db
    .select({ id: clientPhotos.id, kind: clientPhotos.kind, caption: clientPhotos.caption, createdAt: clientPhotos.createdAt })
    .from(clientPhotos)
    .innerJoin(clients, eq(clients.id, clientPhotos.clientId))
    .where(and(eq(clientPhotos.clientId, clientId), isNull(clientPhotos.removedAt), known(session, clients)))
    .orderBy(desc(clientPhotos.createdAt))
    .limit(12);
}

export async function setClientArchived(clientId: string, archived: boolean) {
  return clinicWrite(
    "clinic.clients",
    async (tx, session) => {
      const [row] = await tx
        .update(clients)
        .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
        .where(and(eq(clients.id, clientId), isNull(clients.mergedInto), known(session, clients)))
        .returning({ id: clients.id });
      if (!row) throw new ClinicError("client_not_found");
      return row;
    },
    () => ({ action: archived ? "client_archived" : "client_restored", entityType: "clients", entityId: clientId }),
  );
}

/** Merging cannot be undone from the screen, so it is a manager's. */
export async function mergeTwoClients(input: Parameters<typeof mergeClients>[1]) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      await assertKnown(tx, session, clients, [input.keepId, input.mergeId], "client_not_found");
      return mergeClients(tx, input);
    },
    ({ keep, gone }) => ({
      action: "clients_merged", entityType: "clients", entityId: keep.id,
      after: { kept: keep.clientNumber, merged: gone.clientNumber },
    }),
  );
}

export async function addClientNote(input: { clientId: string; body: string; popup: boolean }) {
  if (!input.body.trim()) throw new ClinicError("note_required");
  return clinicWrite(
    "clinic.clients",
    async (tx, session) => {
      await assertKnown(tx, session, clients, [input.clientId], "client_not_found");
      const [note] = await tx
        .insert(clientNotes)
        .values({ clientId: input.clientId, body: input.body.trim(), popup: input.popup, createdBy: session.user.id })
        .returning({ id: clientNotes.id });
      return note;
    },
    (note) => ({ action: "client_note_added", entityType: "client_notes", entityId: note.id }),
  );
}

/** The old wording stays in the table, taken down, and the new one replaces it. */
export async function editClientNote(input: { noteId: string; body: string; popup: boolean }) {
  if (!input.body.trim()) throw new ClinicError("note_required");
  return clinicWrite(
    "clinic.clients",
    async (tx, session) => {
      const [old] = await tx
        .update(clientNotes)
        .set({ removedAt: new Date(), removedBy: session.user.id })
        .where(and(eq(clientNotes.id, input.noteId), isNull(clientNotes.removedAt)))
        .returning({ clientId: clientNotes.clientId });
      if (!old) throw new ClinicError("nothing_changed");
      await assertKnown(tx, session, clients, [old.clientId], "nothing_changed");
      const [note] = await tx
        .insert(clientNotes)
        .values({ clientId: old.clientId, body: input.body.trim(), popup: input.popup, createdBy: session.user.id })
        .returning({ id: clientNotes.id });
      return note;
    },
    (note) => ({ action: "client_note_edited", entityType: "client_notes", entityId: note.id }),
  );
}

export async function removeClientNote(noteId: string) {
  return clinicWrite(
    "clinic.clients",
    async (tx, session) => {
      const [gone] = await tx
        .update(clientNotes)
        .set({ removedAt: new Date(), removedBy: session.user.id })
        .where(and(eq(clientNotes.id, noteId), isNull(clientNotes.removedAt)))
        .returning({ clientId: clientNotes.clientId });
      await assertKnown(tx, session, clients, [gone?.clientId]);
    },
    () => ({ action: "client_note_removed", entityType: "client_notes", entityId: noteId }),
  );
}

/* ----------------------------------------------------------------- records */

export async function addTreatmentRecord(input: {
  clientId: string; ticketId?: string | null; amendsId?: string | null; complaint?: string; findings?: string;
  diagnosis?: string; diagnosisCode?: string; treatment: string; plan?: string;
}) {
  if (!input.treatment.trim()) throw new ClinicError("treatment_required");
  const text = (v?: string) => v?.trim() || null;
  return clinicWrite(
    "clinic.records",
    async (tx, session) => {
      await assertKnown(tx, session, clients, [input.clientId], "client_not_found");
      await assertClientOwns(tx, input.clientId, input);
      const [row] = await tx
        .insert(treatmentRecords)
        .values({
          clientId: input.clientId, ticketId: input.ticketId || null, amendsId: input.amendsId || null,
          complaint: text(input.complaint), findings: text(input.findings), diagnosis: text(input.diagnosis),
          diagnosisCode: text(input.diagnosisCode)?.toUpperCase() ?? null, treatment: input.treatment.trim(),
          plan: text(input.plan), recordedBy: session.user.id,
        })
        .returning({ id: treatmentRecords.id });
      return row;
    },
    (row) => ({ action: input.amendsId ? "record_amended" : "record_added", entityType: "treatment_records", entityId: row.id }),
  );
}

export async function addClientPhoto(input: {
  clientId: string; ticketId?: string | null; kind: (typeof PHOTO_KINDS)[number]; caption?: string | null; bytes: Uint8Array;
}) {
  const mime = sniff(input.bytes, IMAGE_MIMES);
  if (!mime) throw new ClinicError("photo_type");
  if (input.bytes.length > MAX_IMAGE_BYTES) throw new ClinicError("photo_too_large");
  return clinicWrite(
    "clinic.records",
    async (tx, session) => {
      await assertKnown(tx, session, clients, [input.clientId], "client_not_found");
      await assertClientOwns(tx, input.clientId, { ticketId: input.ticketId });
      const [row] = await tx
        .insert(clientPhotos)
        .values({
          clientId: input.clientId, ticketId: input.ticketId || null, kind: input.kind, caption: input.caption?.trim() || null, mime,
          bytes: input.bytes, createdBy: session.user.id,
        })
        .returning({ id: clientPhotos.id });
      return row;
    },
    (row) => ({ action: "photo_added", entityType: "client_photos", entityId: row.id }),
  );
}

export async function readPhoto(id: string) {
  const { db, session } = await clinicRead("clinic.records");
  const [photo] = await db
    .select({ mime: clientPhotos.mime, bytes: clientPhotos.bytes })
    .from(clientPhotos)
    .innerJoin(clients, eq(clients.id, clientPhotos.clientId))
    .where(and(eq(clientPhotos.id, id), isNull(clientPhotos.removedAt), known(session, clients)));
  return photo ?? null;
}

export async function removeClientPhoto(id: string) {
  return clinicWrite(
    "clinic.records",
    async (tx, session) => {
      const [gone] = await tx
        .update(clientPhotos)
        .set({ removedAt: new Date(), removedBy: session.user.id })
        .where(and(eq(clientPhotos.id, id), isNull(clientPhotos.removedAt)))
        .returning({ clientId: clientPhotos.clientId });
      await assertKnown(tx, session, clients, [gone?.clientId]);
    },
    () => ({ action: "photo_removed", entityType: "client_photos", entityId: id }),
  );
}

/* ---------------------------------------------------------- filled-in forms */

/** Anyone who works the book may hand a client the tablet; reading the answers takes `clinic.records`. */
export async function submitForm(input: {
  formId: string; clientId: string; ticketId?: string | null; answers: FormAnswers; files?: FormFileInput[];
}) {
  return clinicWrite(
    "clinic.view",
    async (tx, session) => {
      const [form] = await tx.select().from(forms).where(and(eq(forms.id, input.formId), known(session, forms)));
      if (!form) throw new ClinicError("form_not_found");
      await assertKnown(tx, session, clients, [input.clientId], "client_not_found");
      return takeForm(tx, { ...input, form, takenBy: session.user.id });
    },
    (row) => ({ action: "form_filled", entityType: "form_responses", entityId: row.id }),
  );
}

export async function readFormResponse(id: string) {
  const { db, session } = await clinicRead("clinic.records");
  const [row] = await db
    .select({
      response: formResponses, client: nameOf, clientNumber: clients.clientNumber, by: users.fullName, color: forms.color,
      subheading: forms.subheading, showLogo: forms.showLogo,
    })
    .from(formResponses)
    .innerJoin(clients, eq(clients.id, formResponses.clientId))
    // Nobody took it when the client filled it in on their own phone.
    .leftJoin(users, eq(users.id, formResponses.takenBy))
    .innerJoin(forms, eq(forms.id, formResponses.formId))
    .where(and(eq(formResponses.id, id), known(session, clients)));
  if (!row) return null;
  const files = await db
    .select({ id: formFiles.id, fieldId: formFiles.fieldId, name: formFiles.name, mime: formFiles.mime })
    .from(formFiles)
    .where(eq(formFiles.responseId, id));
  return { ...row, files };
}

/** Everybody's answers, newest first. */
export async function listFormResponses(input: { query?: string; formId?: string; from?: string; to?: string; limit?: number }) {
  const { db, session } = await clinicRead("clinic.records");
  const zone = pharmacyTimezone();
  return db
    .select({
      id: formResponses.id, form: formResponses.formName, clientId: clients.id, client: nameOf, clientNumber: clients.clientNumber,
      createdAt: formResponses.createdAt, by: users.fullName,
      files: sql<number>`(select count(*)::int from clinic.form_files f where f.response_id = "clinic"."form_responses"."id")`,
    })
    .from(formResponses)
    .innerJoin(clients, eq(clients.id, formResponses.clientId))
    .leftJoin(users, eq(users.id, formResponses.takenBy))
    .where(
      and(
        listedAt(clients, session.branch.id),
        input.query ? clientMatches(input.query) : undefined,
        input.formId ? eq(formResponses.formId, input.formId) : undefined,
        input.from ? gte(formResponses.createdAt, instantAt(input.from, 0, zone)) : undefined,
        input.to ? lt(formResponses.createdAt, instantAt(addDay(input.to, 1), 0, zone)) : undefined,
      ),
    )
    .orderBy(desc(formResponses.createdAt))
    .limit(input.limit ?? 300);
}

export async function readFormFile(id: string) {
  const { db, session } = await clinicRead("clinic.records");
  const [row] = await db
    .select({ file: formFiles })
    .from(formFiles)
    .innerJoin(formResponses, eq(formResponses.id, formFiles.responseId))
    .innerJoin(clients, eq(clients.id, formResponses.clientId))
    .where(and(eq(formFiles.id, id), known(session, clients)));
  return row?.file ?? null;
}

/** All that came with one answer, for the download that holds them together. */
export async function readFormFiles(responseId: string) {
  const { db, session } = await clinicRead("clinic.records");
  const rows = await db
    .select({ file: formFiles })
    .from(formFiles)
    .innerJoin(formResponses, eq(formResponses.id, formFiles.responseId))
    .innerJoin(clients, eq(clients.id, formResponses.clientId))
    .where(and(eq(formFiles.responseId, responseId), known(session, clients)));
  return rows.map((row) => row.file);
}

/* --------------------------------------------------------------- referrals */

/** Clients somebody sent, what they have spent since, and whether that was thanked for. */
export async function listReferrals(input: { open?: boolean } = {}) {
  const { db, session } = await clinicRead("clinic.clients");
  const referrer = alias(clients, "referrer");
  const rows = await db
    .select({
      id: clients.id, name: nameOf, number: clients.clientNumber, createdAt: clients.createdAt, creditedAt: clients.referralCreditedAt,
      referrerId: referrer.id, referrer: sql<string>`trim(${referrer.firstName} || ' ' || ${referrer.lastName})`,
      spent: sql<string>`(select coalesce(sum(t.services_total + t.products_total), 0) from clinic.tickets t where t.client_id = "clinic"."clients"."id" and t.status = 'closed')`,
    })
    .from(clients)
    .innerJoin(referrer, eq(referrer.id, clients.referredBy))
    .where(and(listedAt(clients, session.branch.id), isNull(clients.mergedInto), input.open ? isNull(clients.referralCreditedAt) : undefined))
    .orderBy(desc(clients.createdAt))
    .limit(500);
  return rows.map((r) => ({ ...r, spent: Number(r.spent) }));
}
