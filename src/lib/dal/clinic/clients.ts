import "server-only";

import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import {
  balanceEntries,
  clientNotes,
  clientPhotos,
  clients,
  formResponses,
  forms,
  tickets,
  treatmentRecords,
  users,
} from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import { clientBalance, redeemable } from "@/lib/clinic/checkout";
import {
  assertClientOwns,
  clientMatches,
  createClient,
  mergeClients,
  searchClients,
  updateClient,
  type ClientInput,
} from "@/lib/clinic/clients";
import { ClinicError } from "@/lib/clinic/errors";
import { FORM_TEXT_TYPES, type PHOTO_KINDS } from "@/lib/clinic/enums";
import { unanswered } from "@/lib/clinic/forms";
import { clinicRead, clinicWrite, lineNames } from "./write";

const nameOf = sql<string>`trim(${clients.firstName} || ' ' || ${clients.lastName})`;

export async function findClients(query: string) {
  const { db } = await clinicRead("clinic.view");
  return searchClients(db, query);
}

/** One client, already chosen on another screen, for the booking form. */
export async function pickClient(clientId: string) {
  const { db } = await clinicRead("clinic.view");
  const [row] = await db
    .select({ id: clients.id, name: nameOf, phone: clients.phone })
    .from(clients)
    .where(and(eq(clients.id, clientId), isNull(clients.archivedAt), isNull(clients.mergedInto)));
  return row ?? null;
}

export async function listClients(input: { query?: string; archived?: boolean; page?: number }) {
  const { db } = await clinicRead("clinic.clients");
  const size = 50;
  const where = and(
    input.archived ? and(isNotNull(clients.archivedAt), isNull(clients.mergedInto)) : isNull(clients.archivedAt),
    clientMatches(input.query ?? ""),
  );
  const [rows, total] = await Promise.all([
    db
      .select({
        id: clients.id, number: clients.clientNumber, firstName: clients.firstName, lastName: clients.lastName,
        phone: clients.phone, email: clients.email, category: clients.category,
        lastVisit: sql<string | null>`(select max(t.closed_at) from clinic.tickets t where t.client_id = "clinic"."clients"."id" and t.status = 'closed')`,
      })
      .from(clients)
      .where(where)
      .orderBy(asc(sql`lower(${clients.firstName})`), asc(sql`lower(${clients.lastName})`))
      .limit(size)
      .offset(((input.page ?? 1) - 1) * size),
    db.$count(clients, where),
  ]);
  return { rows, total, pages: Math.max(1, Math.ceil(total / size)) };
}

export async function readClient(clientId: string) {
  const { session, db } = await clinicRead("clinic.clients");
  const [client] = await db.select().from(clients).where(eq(clients.id, clientId));
  if (!client) throw new ClinicError("client_not_found");
  const records = can(session.grant, "clinic.records");
  const [balance, notes, visits, sessions, referrer, entries, stats] = await Promise.all([
    clientBalance(db, clientId),
    db
      .select({ id: clientNotes.id, body: clientNotes.body, popup: clientNotes.popup, createdAt: clientNotes.createdAt, by: users.fullName })
      .from(clientNotes)
      .innerJoin(users, eq(users.id, clientNotes.createdBy))
      .where(and(eq(clientNotes.clientId, clientId), isNull(clientNotes.removedAt)))
      .orderBy(desc(clientNotes.createdAt)),
    db
      .select({
        id: tickets.id, number: tickets.ticketNumber, status: tickets.status, startsAt: tickets.startsAt,
        createdAt: tickets.createdAt, total: tickets.total,
        services: lineNames,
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
        createdAt: balanceEntries.createdAt, by: users.fullName, ticket: tickets.ticketNumber, ticketId: tickets.id,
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
            createdAt: clientPhotos.createdAt, by: users.fullName,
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
  return {
    client, balance, notes, visits, sessions, entries, health,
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
    (tx, session) =>
      input.id
        ? updateClient(tx, input.id, input)
        : createClient(tx, input, { actorId: session.user.id, allowDuplicate: input.allowDuplicate }),
    (client) => ({
      action: input.id ? "client_edited" : "client_added", entityType: "clients", entityId: client.id,
      after: { number: client.clientNumber },
    }),
  );
}

export async function setClientArchived(clientId: string, archived: boolean) {
  return clinicWrite(
    "clinic.clients",
    async (tx) => {
      const [row] = await tx
        .update(clients)
        .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
        .where(and(eq(clients.id, clientId), isNull(clients.mergedInto)))
        .returning({ id: clients.id });
      if (!row) throw new ClinicError("client_not_found");
      return row;
    },
    () => ({ action: archived ? "client_archived" : "client_restored", entityType: "clients", entityId: clientId }),
  );
}

/** Merging cannot be undone from the screen, so it is a manager's. */
export async function mergeTwoClients(input: { keepId: string; mergeId: string }) {
  return clinicWrite(
    "clinic.manage",
    (tx) => mergeClients(tx, input),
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
      const [note] = await tx
        .insert(clientNotes)
        .values({ clientId: input.clientId, body: input.body.trim(), popup: input.popup, createdBy: session.user.id })
        .returning({ id: clientNotes.id });
      return note;
    },
    (note) => ({ action: "client_note_added", entityType: "client_notes", entityId: note.id }),
  );
}

export async function removeClientNote(noteId: string) {
  return clinicWrite(
    "clinic.clients",
    (tx, session) =>
      tx
        .update(clientNotes)
        .set({ removedAt: new Date(), removedBy: session.user.id })
        .where(and(eq(clientNotes.id, noteId), isNull(clientNotes.removedAt))),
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

const PHOTO_TYPES: Record<string, (b: Uint8Array) => boolean> = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8,
  "image/png": (b) => b[0] === 0x89 && b[1] === 0x50,
  "image/webp": (b) => b[0] === 0x52 && b[8] === 0x57,
};

export async function addClientPhoto(input: {
  clientId: string; kind: (typeof PHOTO_KINDS)[number]; caption?: string | null; bytes: Uint8Array;
}) {
  // What the bytes are, not what the upload said they are.
  const mime = Object.keys(PHOTO_TYPES).find((type) => PHOTO_TYPES[type](input.bytes));
  if (!mime) throw new ClinicError("photo_type");
  if (input.bytes.length > 4 * 1024 * 1024) throw new ClinicError("photo_too_large");
  return clinicWrite(
    "clinic.records",
    async (tx, session) => {
      const [row] = await tx
        .insert(clientPhotos)
        .values({
          clientId: input.clientId, kind: input.kind, caption: input.caption?.trim() || null, mime,
          bytes: input.bytes, createdBy: session.user.id,
        })
        .returning({ id: clientPhotos.id });
      return row;
    },
    (row) => ({ action: "photo_added", entityType: "client_photos", entityId: row.id }),
  );
}

export async function readPhoto(id: string) {
  const { db } = await clinicRead("clinic.records");
  const [photo] = await db
    .select({ mime: clientPhotos.mime, bytes: clientPhotos.bytes })
    .from(clientPhotos)
    .where(and(eq(clientPhotos.id, id), isNull(clientPhotos.removedAt)));
  return photo ?? null;
}

export async function removeClientPhoto(id: string) {
  return clinicWrite(
    "clinic.records",
    (tx, session) =>
      tx
        .update(clientPhotos)
        .set({ removedAt: new Date(), removedBy: session.user.id })
        .where(and(eq(clientPhotos.id, id), isNull(clientPhotos.removedAt))),
    () => ({ action: "photo_removed", entityType: "client_photos", entityId: id }),
  );
}

/* ---------------------------------------------------------- filled-in forms */

/** Anyone who works the book may hand a client the tablet; reading the answers takes `clinic.records`. */
export async function submitForm(input: {
  formId: string; clientId: string; ticketId?: string | null; answers: Record<string, string | string[]>;
}) {
  return clinicWrite(
    "clinic.view",
    async (tx, session) => {
      const [form] = await tx.select().from(forms).where(and(eq(forms.id, input.formId), isNull(forms.archivedAt)));
      if (!form) throw new ClinicError("form_not_found");
      await assertClientOwns(tx, input.clientId, { ticketId: input.ticketId });
      // Only answers to questions on the form, and signatures only as drawn.
      const answers: Record<string, string | string[]> = {};
      for (const field of form.fields) {
        if (FORM_TEXT_TYPES.includes(field.type)) continue;
        const value = input.answers[field.id];
        if (value == null) continue;
        if (field.type === "signature") {
          if (typeof value !== "string" || (value && !value.startsWith("data:image/png;base64,")) || value.length > 400_000) {
            throw new ClinicError("form_invalid");
          }
          answers[field.id] = value;
        } else if (Array.isArray(value)) answers[field.id] = value.map((v) => String(v).slice(0, 2000)).slice(0, 100);
        else answers[field.id] = String(value).slice(0, 8000);
      }
      const missing = unanswered(form.fields, answers);
      if (missing.length) throw new ClinicError("form_incomplete", { fields: missing.join(",") });
      const [row] = await tx
        .insert(formResponses)
        .values({
          formId: form.id, clientId: input.clientId, ticketId: input.ticketId || null,
          formName: form.name, fields: form.fields, answers, takenBy: session.user.id,
        })
        .returning({ id: formResponses.id });
      return row;
    },
    (row) => ({ action: "form_filled", entityType: "form_responses", entityId: row.id }),
  );
}

export async function readFormResponse(id: string) {
  const { db } = await clinicRead("clinic.records");
  const [row] = await db
    .select({
      response: formResponses, client: nameOf, clientNumber: clients.clientNumber, by: users.fullName, color: forms.color,
      subheading: forms.subheading,
    })
    .from(formResponses)
    .innerJoin(clients, eq(clients.id, formResponses.clientId))
    .innerJoin(users, eq(users.id, formResponses.takenBy))
    .innerJoin(forms, eq(forms.id, formResponses.formId))
    .where(eq(formResponses.id, id));
  return row ?? null;
}

