import { eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clients, formFiles, formResponses, type forms } from "@/db/schema";
import { today } from "@/lib/format/date";
import { assertClientOwns } from "./clients";
import { CLIENT_INFO, FORM_TEXT_TYPES } from "./enums";
import { ClinicError } from "./errors";
import { fileName, FORM_FILE_MIMES, MAX_FORM_FILE_BYTES, MAX_FORM_FILES, MAX_FORM_TOTAL_BYTES, sniff } from "./files";
import { unanswered } from "./forms";
import { normalisePhone } from "./phone";

export type FormFileInput = { fieldId: string; name: string; bytes: Uint8Array };
export type FormAnswers = Record<string, string | string[]>;

/**
 * One filled-in form, kept as it was answered.
 *
 * The same way in for a client holding the clinic's tablet and one who opened
 * a link at home, so neither can leave a required answer out. The questions
 * are copied beside the answers: editing the form later must not change what
 * somebody signed.
 */
export async function takeForm(
  tx: Database,
  input: {
    form: typeof forms.$inferSelect; clientId: string; ticketId?: string | null; answers: FormAnswers; files?: FormFileInput[];
    /** Null when they filled it in on their own phone. */
    takenBy: string | null;
  },
) {
  const { form, clientId } = input;
  if (form.archivedAt || form.draft) throw new ClinicError("form_not_found");
  await assertClientOwns(tx, clientId, { ticketId: input.ticketId });
  const files = checkFiles(form.fields.filter((f) => f.type === "file").map((f) => f.id), input.files ?? []);

  // Only answers to questions on the form, and signatures only as drawn.
  const answers: FormAnswers = {};
  for (const field of form.fields) {
    if (FORM_TEXT_TYPES.includes(field.type)) continue;
    if (field.type === "file") {
      const mine = files.filter((f) => f.fieldId === field.id);
      if (mine.length) answers[field.id] = mine.map((f) => f.name);
      continue;
    }
    const value = input.answers[field.id];
    if (value == null) continue;
    if (field.type === "signature") {
      if (typeof value !== "string" || (value && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/u.test(value)) || value.length > 400_000) throw new ClinicError("form_invalid");
      answers[field.id] = value;
    } else if (Array.isArray(value)) answers[field.id] = value.map((v) => String(v).slice(0, 2000)).slice(0, 100);
    else answers[field.id] = String(value).slice(0, 8000);
  }
  const missing = unanswered(form.fields, answers);
  if (missing.length) throw new ClinicError("form_incomplete", { fields: missing.join(",") });

  const [row] = await tx
    .insert(formResponses)
    .values({
      formId: form.id, clientId, ticketId: input.ticketId || null, formName: form.name, fields: form.fields, answers, takenBy: input.takenBy,
    })
    .returning({ id: formResponses.id });
  if (files.length) await tx.insert(formFiles).values(files.map((f) => ({ ...f, responseId: row.id })));
  const details = form.fields.find((f) => f.type === "client_info");
  if (details && Array.isArray(answers[details.id])) await updateFromForm(tx, clientId, answers[details.id] as string[]);
  return row;
}

function checkFiles(fieldIds: readonly string[], files: readonly FormFileInput[]) {
  if (files.reduce((sum, f) => sum + f.bytes.length, 0) > MAX_FORM_TOTAL_BYTES) throw new ClinicError("file_too_large");
  return files.map((f) => {
    if (!fieldIds.includes(f.fieldId)) throw new ClinicError("form_invalid");
    if (files.filter((x) => x.fieldId === f.fieldId).length > MAX_FORM_FILES) throw new ClinicError("too_many_files", { max: MAX_FORM_FILES });
    if (f.bytes.length > MAX_FORM_FILE_BYTES) throw new ClinicError("file_too_large");
    const mime = sniff(f.bytes, FORM_FILE_MIMES);
    if (!mime) throw new ClinicError("file_type");
    return { fieldId: f.fieldId, name: fileName(f.name), mime, bytes: f.bytes };
  });
}

/**
 * The client's own details, as they wrote them on the form. They know their
 * name best, so what they filled in replaces what the clinic had; what they
 * left blank, or wrote in a way nobody could use, changes nothing.
 */
async function updateFromForm(tx: Database, clientId: string, values: readonly string[]) {
  const given = Object.fromEntries(CLIENT_INFO.map((key, i) => [key, values[i]?.trim() ?? ""])) as Record<(typeof CLIENT_INFO)[number], string>;
  const [client] = await tx.select().from(clients).where(eq(clients.id, clientId));
  if (!client) return;
  const set: Partial<typeof clients.$inferInsert> = {};
  if (given.name && given.name.toLowerCase() !== `${client.firstName} ${client.lastName}`.trim().toLowerCase()) {
    const [first, ...rest] = given.name.split(/\s+/u);
    set.firstName = first.slice(0, 120);
    set.lastName = rest.join(" ").slice(0, 120);
  }
  const phone = given.phone ? normalisePhone(given.phone) : null;
  if (phone) set.phone = phone;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(given.email)) set.email = given.email.toLowerCase();
  if (given.address) set.address = given.address.slice(0, 500);
  if (/^\d{4}-\d{2}-\d{2}$/u.test(given.birthday) && given.birthday <= today()) set.birthday = given.birthday;
  if (given.reminders === "whatsapp" || given.reminders === "email" || given.reminders === "none") set.remindBy = given.reminders;
  if (given.promotions === "yes") Object.assign(set, { promoOptIn: true, unsubscribedAt: null });
  if (given.promotions === "no") set.promoOptIn = false;
  if (Object.keys(set).length) await tx.update(clients).set({ ...set, updatedAt: new Date() }).where(eq(clients.id, clientId));
}
