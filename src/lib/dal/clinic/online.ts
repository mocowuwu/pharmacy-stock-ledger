import "server-only";

import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import type { Database } from "@/db";
import { clients, tickets } from "@/db/schema";
import { listedIds } from "@/lib/branches/separate";
import { cookieSecureFor } from "@/lib/auth/session";
import { addDay } from "@/lib/attendance/schedule";
import { ClinicError } from "@/lib/clinic/errors";
import { bookOnline, nextFreeDay, onlineCatalogue, onlineClinic, onlineClinics, onlineSlots } from "@/lib/clinic/online";
import { queueRequest, queueVisit } from "@/lib/clinic/messages";
import { today } from "@/lib/format/date";
import { whoIs } from "./portal";
import { limited, noteFrom, openClinic, publicClinic, shaped } from "./public";
import { sendSoon } from "./write";

/**
 * The booking page: the one part of the app that answers people with no
 * account. So there is no permission to check here, and three things stand in
 * for it. Nothing answers until the clinic has switched the page on. What
 * arrives is taken apart by shape before any of it reaches a query. And what
 * goes back is only what the clinic publishes: services, first names on the
 * book, free times -- never a client, and never whether one exists.
 */
const choices = z.array(z.object({ serviceId: z.uuid(), employeeId: z.uuid().nullable() })).min(1).max(6);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
/** Which clinic, once there is more than one that takes bookings. */
const clinic = z.uuid().nullish();
const slotsInput = z.object({ clinic, firstDay: day, choices });
const bookingInput = z.object({
  clinic,
  day,
  minute: z.number().int().min(0).max(1440),
  choices,
  client: z.object({
    firstName: z.string().max(120),
    lastName: z.string().max(120).optional(),
    phone: z.string().max(40),
    email: z.string().max(200).nullish(),
  }),
  notes: z.string().max(1000).nullish(),
  address: z.string().max(500).nullish(),
  acceptPolicy: z.boolean(),
});

/** Past the page's password, if the clinic set one: a page for its own clients, not for search engines. */
const DOOR = "clinic_door";
const doorKey = (password: string) => createHash("sha256").update(`door:${password}`).digest("hex");
async function doorOpen(password: string | null) {
  return !password || (await cookies()).get(DOOR)?.value === doorKey(password);
}
export async function openDoor(input: unknown, at?: unknown) {
  const typed = shaped(z.string().max(60), input);
  await limited("door", 10, 15);
  const { options } = await openClinic(shaped(clinic, at));
  const { password } = options.site;
  if (password && typed.trim() !== password) throw new ClinicError("wrong_password");
  if (password) (await cookies()).set(DOOR, doorKey(password), { httpOnly: true, sameSite: "lax", path: "/book", maxAge: 30 * 86_400, secure: cookieSecureFor((await headers()).get("x-forwarded-proto")) });
}

/**
 * While the clinics are one this is one page, which asks where to come once more
 * than one of them takes bookings. Kept separate, each has a page of its own that
 * never speaks of another; only an address that names none asks which is meant.
 */
export async function bookingPage(wanted?: string) {
  const first = await publicClinic(wanted);
  const named = first.own != null && first.own === wanted;
  const places = first.on && !named && first.own ? await onlineClinics(first.db) : [];
  const clinic = places.length === 1 ? await publicClinic(places[0].id) : first;
  const choosing = places.length > 1;
  const { phone, logo, options, bookingOn } = clinic;
  const name = choosing ? clinic.business : clinic.name;
  const locked = bookingOn && !choosing && !(await doorOpen(options.site.password));
  const look = { own: clinic.own, name, phone, logo, color: options.site.color, analyticsId: options.site.analyticsId, accounts: options.site.accounts, gifts: options.onlineGifts.enabled, welcome: options.site.welcome, place: clinic.address, home: options.website.published };
  if (choosing) return { ...look, locked, clinics: places, at: null, catalogue: null, me: null };
  if (!bookingOn || locked) return { ...look, locked, clinics: [], at: null, catalogue: null, me: null };
  const clinics = (await onlineClinics(clinic.db)).filter((c) => !clinic.own || c.id === clinic.own);
  const at = clinics.find((c) => c.id === wanted) ?? (clinics.length === 1 ? clinics[0] : null);
  const [catalogue, who] = [at ? await onlineCatalogue(clinic.db, at.id) : null, options.site.accounts ? await whoIs(clinic.db) : null];
  const me = who && at && (await listedIds(clinic.db, clients, [who.id], at.id)).size ? who : null;
  // With several to choose between, each says where it is; with one, the page looks as it always has.
  return { ...look, locked, clinics, at: clinics.length > 1 ? at : null, catalogue, me };
}
export type BookingLook = Omit<Awaited<ReturnType<typeof bookingPage>>, "catalogue">;
export type BookingCatalogue = NonNullable<Awaited<ReturnType<typeof bookingPage>>["catalogue"]>;

async function openBooking(chosen: string | null | undefined) {
  const first = await openClinic(chosen);
  // Nobody said which, and only one takes bookings: that one.
  const only = first.own && !chosen ? await onlineClinic(first.db) : null;
  const open = only ? await openClinic(only.id) : first;
  if (!open.bookingOn) throw new ClinicError("online_off");
  if (!(await doorOpen(open.options.site.password))) throw new ClinicError("wrong_password");
  const at = await onlineClinic(open.db, chosen ?? only?.id);
  if (!at || (open.own && open.own !== at.id)) throw new ClinicError("clinic_required");
  return { ...open, at };
}

/** The next day with something free, when the week on screen has nothing. */
export async function nextDay(input: unknown) {
  const { clinic: chosen, firstDay, choices: picked } = shaped(slotsInput, input);
  const { db, at } = await openBooking(chosen);
  await limited("next", 60, 10);
  return nextFreeDay(db, at.id, firstDay, picked);
}

/** Free times for a week from a day, so the page can grey out the full ones. */
export async function bookingSlots(input: unknown) {
  const { clinic: chosen, firstDay, choices: picked } = shaped(slotsInput, input);
  const { db, at: place } = await openBooking(chosen);
  const days: Array<{ day: string; slots: Awaited<ReturnType<typeof onlineSlots>> }> = [];
  for (let i = 0; i < 7; i += 1) {
    const at = addDay(firstDay, i);
    const slots = at < today() ? [] : await onlineSlots(db, place.id, at, picked).catch((error) => {
      // A day outside the window is simply a day with nothing free.
      if (error instanceof ClinicError && error.code === "day_not_offered") return [];
      throw error;
    });
    days.push({ day: at, slots });
  }
  return days;
}

export async function sendBooking(input: unknown) {
  const booking = shaped(bookingInput, input);
  const { db, options, at } = await openBooking(booking.clinic);
  await limited("book", 20, 60);
  const me = options.site.accounts ? await whoIs(db) : null;
  const sent = await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const result = await bookOnline(tx, { ...booking, clinic: at.id }, me?.id);
    if (result.status === "scheduled") await queueVisit(tx, "scheduled", result.id, null);
    await queueRequest(tx, result.id);
    await noteFrom(tx, "booking page", "booked_online", "tickets", result.id, { day: booking.day, minute: booking.minute, status: result.status });
    const [row] = await tx.select({ meetingUrl: tickets.meetingUrl }).from(tickets).where(eq(tickets.id, result.id));
    return { number: result.ticketNumber, status: result.status, employees: result.employees, meetingUrl: result.status === "scheduled" ? (row?.meetingUrl ?? null) : null };
  });
  sendSoon();
  return sent;
}
