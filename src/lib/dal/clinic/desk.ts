import "server-only";

import { cookies, headers } from "next/headers";
import { z } from "zod";
import type { Database } from "@/db";
import { clockIn } from "@/lib/attendance/schedule";
import { cookieSecureFor } from "@/lib/auth/session";
import { branchCard, clinicTitle } from "@/lib/branches/branches";
import { ClinicError } from "@/lib/clinic/errors";
import { kioskArrive, kioskCatalogue, kioskOf, kioskTime, kioskVisits, kioskWalkIn } from "@/lib/clinic/kiosk";
import { queueVisit } from "@/lib/clinic/messages";
import { pharmacyTimezone } from "@/lib/format/date";
import { limited, noteFrom, openClinic, publicClinic, shaped } from "./public";
import { sendSoon } from "./write";

const KIOSK_COOKIE = "clinic_kiosk";
export async function keepKioskKey(token: string) {
  (await cookies()).set(KIOSK_COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/book/kiosk", maxAge: 400 * 86_400, secure: cookieSecureFor((await headers()).get("x-forwarded-proto")) });
}

/**
 * The front desk tablet's side. The key in its browser stands in for a
 * sign-in: every call looks it up again, so a tablet that is switched off in
 * Settings stops at its next tap.
 */
async function atTheDesk() {
  const clinic = await openClinic();
  const kiosk = await kioskOf(clinic.db, (await cookies()).get(KIOSK_COOKIE)?.value);
  if (!kiosk) throw new ClinicError("kiosk_off");
  return { ...clinic, kiosk };
}

export async function deskPage() {
  const { db, on } = await publicClinic();
  const kiosk = on ? await kioskOf(db, (await cookies()).get(KIOSK_COOKIE)?.value) : null;
  const clinic = await publicClinic(kiosk?.branchId);
  // With several clinics the tablet says which one it is standing in.
  const card = kiosk && (await branchCard(clinic.db, kiosk.branchId));
  return { name: clinic.name && clinicTitle(clinic.name, card?.branch), logo: clinic.logo, look: clinic.options.kiosk, catalogue: kiosk ? await kioskCatalogue(clinic.db, kiosk.branchId) : null };
}
/** Whether a set-up link still works, before its key is kept. */
export async function kioskKeyWorks(token: string) {
  const clinic = await publicClinic();
  return clinic.on && (await kioskOf(clinic.db, token)) != null;
}

const phone = z.string().min(1).max(40);

export async function deskVisits(input: unknown) {
  const { db, kiosk } = await atTheDesk();
  await limited("kiosk", 60, 10);
  const rows = await kioskVisits(db, kiosk.branchId, shaped(phone, input));
  return rows.map((r) => ({ id: r.id, firstName: r.firstName, time: clockIn(r.startsAt!, pharmacyTimezone()), services: r.services, here: r.status === "checked_in" }));
}

export async function deskArrive(ticketId: unknown, number: unknown) {
  const { db, kiosk } = await atTheDesk();
  const id = shaped(z.uuid(), ticketId);
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    await kioskArrive(tx, kiosk.branchId, id, shaped(phone, number));
    await noteFrom(tx, "kiosk", "arrived", "tickets", id, { kiosk: kiosk.name });
  });
}

const choice = z.object({ serviceId: z.uuid(), employeeId: z.uuid().nullable() });
export async function deskTime(input: unknown) {
  const { db, kiosk } = await atTheDesk();
  return kioskTime(db, kiosk.branchId, shaped(choice, input));
}

const walkIn = choice.extend({ firstName: z.string().max(120), lastName: z.string().max(120).optional(), phone, email: z.string().max(200).nullish(), as: z.enum(["book", "waitlist"]) });
export async function deskWalkIn(input: z.input<typeof walkIn>) {
  const typed = shaped(walkIn, input);
  const { db, kiosk } = await atTheDesk();
  await limited("walk-in", 40, 60);
  const done = await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const result = await kioskWalkIn(tx, kiosk.branchId, typed);
    if (result.as === "book") await queueVisit(tx, "scheduled", result.id, null);
    await noteFrom(tx, "kiosk", result.as === "book" ? "booked_kiosk" : "waitlist_kiosk", result.as === "book" ? "tickets" : "waitlist", result.id, { kiosk: kiosk.name });
    return result;
  });
  sendSoon();
  return { as: done.as, minute: done.minute, employee: done.employee };
}
