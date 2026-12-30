import "server-only";

import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Database } from "@/db";
import { settings } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { addDay } from "@/lib/attendance/schedule";
import { ClinicError } from "@/lib/clinic/errors";
import { bookOnline, onlineCatalogue, onlineSlots } from "@/lib/clinic/online";
import { adoptPharmacyTimezone, today } from "@/lib/format/date";

/**
 * The booking page: the one part of the app that answers people with no
 * account. So there is no permission to check here, and three things stand in
 * for it. Nothing answers until the clinic has switched the page on. What
 * arrives is taken apart by shape before any of it reaches a query. And what
 * goes back is only what the clinic publishes: services, first names on the
 * book, free times -- never a client, and never whether one exists.
 */
async function open() {
  const db = await getDb();
  const [row] = await db
    .select({ name: settings.businessName, phone: settings.businessPhone, timezone: settings.timezone, on: settings.clinicEnabled })
    .from(settings)
    .where(eq(settings.id, 1));
  adoptPharmacyTimezone(row?.timezone);
  return { db, name: row?.name?.trim() || null, phone: row?.phone?.trim() || null, on: row?.on === true };
}

const choices = z.array(z.object({ serviceId: z.uuid(), employeeId: z.uuid().nullable() })).min(1).max(6);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const slotsInput = z.object({ firstDay: day, choices });
const bookingInput = z.object({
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
  acceptPolicy: z.boolean(),
});

/** Whatever was sent, in the shape it should have, or a refusal. */
function shaped<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ClinicError("not_found");
  return result.data;
}

export async function bookingPage() {
  const { db, name, phone, on } = await open();
  return { name, phone, catalogue: on ? await onlineCatalogue(db) : null };
}
export type BookingCatalogue = NonNullable<Awaited<ReturnType<typeof bookingPage>>["catalogue"]>;

/** Free times for a week from a day, so the page can grey out the full ones. */
export async function bookingSlots(input: unknown) {
  const { firstDay, choices: picked } = shaped(slotsInput, input);
  const { db, on } = await open();
  if (!on) throw new ClinicError("online_off");
  const days: Array<{ day: string; slots: Awaited<ReturnType<typeof onlineSlots>> }> = [];
  for (let i = 0; i < 7; i += 1) {
    const at = addDay(firstDay, i);
    const slots = at < today() ? [] : await onlineSlots(db, at, picked).catch((error) => {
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
  const { db, on } = await open();
  if (!on) throw new ClinicError("online_off");
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const result = await bookOnline(tx, booking);
    // Nobody was signed in, and the log says so rather than naming an account.
    await recordAudit(
      { userId: null, actorLabel: "booking page", action: "clinic.booked_online", entityType: "clinic.tickets", entityId: result.id, after: { day: booking.day, minute: booking.minute, status: result.status } },
      tx,
    );
    return { number: result.ticketNumber, status: result.status, employees: result.employees };
  });
}
