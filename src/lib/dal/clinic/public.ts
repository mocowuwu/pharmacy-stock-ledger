import "server-only";

import { and, desc, eq, isNull } from "drizzle-orm";
import { headers } from "next/headers";
import type { z } from "zod";
import { getDb, type Database } from "@/db";
import { clinicImages, settings } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { loadSettings } from "@/lib/clinic/book";
import { ClinicError } from "@/lib/clinic/errors";
import { slowDown } from "@/lib/clinic/limiter";
import { readOptions } from "@/lib/clinic/options";
import { adoptPharmacyTimezone } from "@/lib/format/date";

/** What the pages for people without an account all start from. Nothing in it is private. */
export async function publicClinic() {
  const db = await getDb();
  const [row] = await db
    .select({ name: settings.businessName, phone: settings.businessPhone, address: settings.businessAddress, timezone: settings.timezone, on: settings.clinicEnabled })
    .from(settings)
    .where(eq(settings.id, 1));
  adoptPharmacyTimezone(row?.timezone);
  const clinic = await loadSettings(db);
  const [logo] = await db
    .select({ id: clinicImages.id })
    .from(clinicImages)
    .where(and(eq(clinicImages.kind, "logo"), isNull(clinicImages.removedAt)))
    .orderBy(desc(clinicImages.createdAt))
    .limit(1);
  const options = readOptions(clinic.options);
  return {
    db, on: row?.on === true, bookingOn: row?.on === true && clinic.onlineEnabled, showPrices: clinic.onlineShowPrices,
    name: row?.name?.trim() || null, phone: row?.phone?.trim() || null, address: row?.address?.trim() || null,
    logo: logo ? `/book/image/${logo.id}` : null, options,
  };
}
export type PublicClinic = Awaited<ReturnType<typeof publicClinic>>;

/** The same, or a refusal while the clinic is switched off. */
export async function openClinic(): Promise<PublicClinic> {
  const clinic = await publicClinic();
  if (!clinic.on) throw new ClinicError("online_off");
  return clinic;
}

/** Whatever was sent, in the shape it should have, or a refusal. */
export function shaped<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ClinicError("not_found");
  return result.data;
}

/** Counted per visitor, as well as the caller's own limits can tell one from another. */
export async function limited(what: string, max: number, minutes: number) {
  const h = await headers();
  const from = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "here";
  slowDown(`${what}:${from}`, max, minutes);
}

/** Nobody was signed in, and the log says which page it was rather than naming an account. */
export function noteFrom(tx: Database, label: "booking page" | "client page" | "kiosk" | "gift card page", action: string, entityType: string, entityId: string | null, after?: unknown) {
  return recordAudit({ userId: null, actorLabel: label, action: `clinic.${action}`, entityType: `clinic.${entityType}`, entityId, after }, tx);
}
