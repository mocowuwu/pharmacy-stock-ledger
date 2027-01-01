import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clients, clinicEmployees, clinicImages, kiosks, serviceCategories, services } from "@/db/schema";
import { addDay, instantAt } from "@/lib/attendance/schedule";
import { allBranches } from "@/lib/branches/branches";
import { clinicsSeparate, listedAt, listedIds } from "@/lib/branches/separate";
import { pharmacyTimezone, today } from "@/lib/format/date";
import { loadLimits, loadShifts, lockDay, servicesAt, shiftsAt, writeAppointment } from "./book";
import { createClient, parseClient } from "./clients";
import { ClinicError } from "./errors";
import { linkHash } from "./links";
import { walkInNow, type OnlineChoice } from "./online";
import { loadOptions } from "./options";
import { normalisePhone } from "./phone";
import { picturesOf } from "./pictures";
import { arrive, visitsToday } from "./portal";
import { saveWaitlist } from "./waitlist";

/**
 * The tablet at the front desk.
 *
 * Its browser holds a key, not an account, and can do three things: check in
 * somebody who has a visit today, book somebody in, or put them on the waiting
 * list. Anybody in the room can press its buttons, so it never lists clients
 * and answers a phone number only with today's visits and a first name.
 */

export async function createKiosk(tx: Database, name: string, branchId: string, actorId: string) {
  if (!name.trim()) throw new ClinicError("name_required");
  const token = randomBytes(24).toString("base64url");
  const [row] = await tx.insert(kiosks).values({ name: name.trim().slice(0, 60), branchId, tokenHash: linkHash(token), createdBy: actorId }).returning({ id: kiosks.id });
  return { id: row.id, token };
}

export async function revokeKiosk(tx: Database, id: string) {
  await tx.update(kiosks).set({ revokedAt: new Date() }).where(and(eq(kiosks.id, id), isNull(kiosks.revokedAt)));
}

export const listKiosks = (tx: Database, branchId: string) =>
  tx.select({ id: kiosks.id, name: kiosks.name, createdAt: kiosks.createdAt, lastSeenAt: kiosks.lastSeenAt }).from(kiosks).where(and(isNull(kiosks.revokedAt), eq(kiosks.branchId, branchId))).orderBy(desc(kiosks.createdAt));

/** The device behind a key and the clinic it stands in, or null when it was switched off. */
export async function kioskOf(tx: Database, token: string | undefined) {
  if (!token || !/^[\w-]{20,64}$/u.test(token)) return null;
  const [row] = await tx.update(kiosks).set({ lastSeenAt: new Date() }).where(and(eq(kiosks.tokenHash, linkHash(token)), isNull(kiosks.revokedAt))).returning({ id: kiosks.id, name: kiosks.name, branchId: kiosks.branchId });
  return row ?? null;
}

/** What can be asked for at the desk, and who is there to do it. */
export async function kioskCatalogue(tx: Database, branchId: string) {
  const { kiosk } = await loadOptions(tx, branchId);
  const [doneHere, shiftOf] = [await servicesAt(tx, branchId), shiftsAt(await loadShifts(tx, [today()]), branchId)];
  const several = (await allBranches(tx)).length > 1;
  // A clinic that started from a copy of the main one's settings may still hold its choice of categories. One that is on none of this clinic's own has not been made for it.
  const picked = kiosk.categoryIds && [...(await listedIds(tx, serviceCategories, kiosk.categoryIds, branchId))];
  const only = picked && (picked.length > 0 || !(await clinicsSeparate(tx))) ? picked : null;
  const [all, team, pictures] = await Promise.all([
    tx
      .select({ id: services.id, name: services.name, description: services.clientDescription, category: serviceCategories.name, categoryId: services.categoryId, price: services.price, minutes: services.durationMinutes })
      .from(services)
      .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
      .where(and(isNull(services.archivedAt), isNull(serviceCategories.archivedAt), eq(services.video, false), only ? inArray(services.categoryId, only) : undefined))
      .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name), asc(services.sortOrder), asc(services.name)),
    tx
      .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, title: clinicEmployees.title })
      .from(clinicEmployees)
      .where(and(eq(clinicEmployees.active, true), eq(clinicEmployees.onBook, true), eq(clinicEmployees.onSite, true)))
      .orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName)),
    tx.select({ id: clinicImages.id, ownerId: clinicImages.ownerId, kind: clinicImages.kind }).from(clinicImages).where(and(inArray(clinicImages.kind, ["employee", "kiosk", "category"]), picturesOf(branchId))).orderBy(desc(clinicImages.createdAt)),
  ]);
  const rows = all.filter((r) => doneHere(r.id));
  // With one clinic, whoever is off today is still shown; with several, only who is at this one.
  const people = several ? team.filter((p) => shiftOf(p.id, today())) : team;
  const limits = await loadLimits(tx, rows.map((r) => r.id), branchId);
  return {
    look: kiosk,
    background: pictures.find((p) => p.kind === "kiosk")?.id ?? null,
    services: rows.map((r) => ({
      ...r, picture: pictures.find((p) => p.kind === "category" && p.ownerId === r.categoryId)?.id ?? null, description: kiosk.descriptions ? r.description : null, price: kiosk.prices ? r.price : null,
      employeeIds: people.map((p) => p.id).filter((id) => (limits.people.get(r.id) ?? [id]).includes(id)),
    })),
    employees: people.map((p) => ({ ...p, photo: kiosk.photos ? (pictures.find((x) => x.kind === "employee" && x.ownerId === p.id)?.id ?? null) : null })),
  };
}
export type KioskCatalogue = Awaited<ReturnType<typeof kioskCatalogue>>;

function todaySpan() {
  const zone = pharmacyTimezone();
  return [instantAt(today(), 0, zone), instantAt(addDay(today(), 1), 0, zone)] as const;
}

/** Today's visits under a number. A first name is as much as the screen may say. */
export async function kioskVisits(tx: Database, branchId: string, typed: string) {
  const phone = normalisePhone(typed);
  if (!phone) throw new ClinicError("invalid_phone");
  return visitsToday(tx, branchId, phone, ...todaySpan());
}

export async function kioskArrive(tx: Database, branchId: string, ticketId: string, typed: string) {
  const phone = normalisePhone(typed);
  if (!phone) throw new ClinicError("invalid_phone");
  await arrive(tx, branchId, ticketId, phone);
}

export type WalkIn = {
  firstName: string; lastName?: string; phone: string; email?: string | null; serviceId: string; employeeId: string | null;
  /** Book the first free time, or wait for somebody to call them. */
  as: "book" | "waitlist";
};

async function walkInClient(tx: Database, branchId: string, input: WalkIn) {
  const { kiosk } = await loadOptions(tx, branchId);
  const details = parseClient({ firstName: input.firstName, lastName: input.lastName, phone: input.phone, email: kiosk.email === "no" ? null : input.email });
  if (!details.phone) throw new ClinicError("phone_required");
  if (kiosk.email === "require" && !details.email) throw new ClinicError("email_required");
  const [known] = await tx
    .select({ id: clients.id, firstName: clients.firstName })
    .from(clients)
    .where(and(eq(clients.phone, details.phone), isNull(clients.archivedAt), listedAt(clients, branchId)))
    .orderBy(asc(clients.createdAt))
    .then((rows) => rows.filter((r) => r.firstName.toLowerCase() === details.firstName.toLowerCase()));
  return known?.id ?? (await createClient(tx, { firstName: details.firstName, lastName: details.lastName, phone: details.phone, email: details.email }, { actorId: null, allowDuplicate: true, source: "kiosk", branchId })).id;
}

const choiceOf = (input: Pick<WalkIn, "serviceId" | "employeeId">): OnlineChoice[] => [{ serviceId: input.serviceId, employeeId: input.employeeId }];

/** When the next free time is, before anybody types their name. */
export async function kioskTime(tx: Database, branchId: string, input: Pick<WalkIn, "serviceId" | "employeeId">) {
  const { services: offered, employees } = await kioskCatalogue(tx, branchId);
  if (!offered.some((s) => s.id === input.serviceId)) throw new ClinicError("service_not_found");
  const found = await walkInNow(tx, branchId, choiceOf(input), employees.map((e) => e.id));
  return found && { minute: found.minute, employee: found.plan[0].employeeName };
}

/** Somebody who came without a visit: booked in from now, or waiting. */
export async function kioskWalkIn(tx: Database, branchId: string, input: WalkIn) {
  const catalogue = await kioskCatalogue(tx, branchId);
  const { walkIns } = catalogue.look;
  if (walkIns === "off" || (walkIns === "waitlist" && input.as === "book")) throw new ClinicError("kiosk_off");
  if (!catalogue.services.some((s) => s.id === input.serviceId)) throw new ClinicError("service_not_found");
  if (input.employeeId && !catalogue.employees.some((e) => e.id === input.employeeId)) throw new ClinicError("employee_not_found");
  if (input.as === "waitlist") {
    const clientId = await walkInClient(tx, branchId, input);
    const row = await saveWaitlist(tx, { branchId, clientId, serviceId: input.serviceId, employeeId: input.employeeId, times: [{ day: today(), from: null, to: null }], here: true }, null);
    return { as: "waitlist" as const, id: row.id, minute: null, employee: null };
  }
  await lockDay(tx, today());
  const found = await walkInNow(tx, branchId, choiceOf(input), catalogue.employees.map((e) => e.id));
  if (!found) throw new ClinicError("slot_taken");
  const clientId = await walkInClient(tx, branchId, input);
  const saved = await writeAppointment(
    tx, { branchId, clientId, day: today(), lines: found.plan.map((l) => l.input) }, { day: today(), lines: found.plan }, { id: null }, null,
    { status: "scheduled", source: "kiosk" },
  );
  await arrive(tx, branchId, saved.id, normalisePhone(input.phone)!);
  return { as: "book" as const, id: saved.id, minute: found.minute, employee: found.plan[0].employeeName };
}
