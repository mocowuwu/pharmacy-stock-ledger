import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { cache } from "react";
import type { z } from "zod";
import { getDb, type Database } from "@/db";
import { clinicImages } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { clinicCards } from "@/lib/branches/branches";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { loadSettings } from "@/lib/clinic/book";
import { ClinicError } from "@/lib/clinic/errors";
import { slowDown } from "@/lib/clinic/limiter";
import { readOptions } from "@/lib/clinic/options";
import { picturesOf } from "@/lib/clinic/pictures";
import { settingsRow } from "@/lib/settings-row";

const published = cache(async (wanted: string | null) => {
  const db = await getDb();
  const row = await settingsRow(db);
  const cards = row?.clinicsSeparate ? await clinicCards(db) : [];
  // Each has pages of its own while the clinics are kept separate; an address that names none is the main one's.
  const at = cards.length > 1 ? (cards.find((c) => c.id === wanted) ?? cards.find((c) => c.id === MAIN_BRANCH_ID)) : undefined;
  const home = at?.id ?? MAIN_BRANCH_ID;
  const [clinic, [logo]] = await Promise.all([
    loadSettings(db, home),
    db
      .select({ id: clinicImages.id })
      .from(clinicImages)
      .where(and(eq(clinicImages.kind, "logo"), picturesOf(home)))
      .orderBy(desc(clinicImages.createdAt))
      .limit(1),
  ]);
  const on = row?.clinicEnabled === true;
  const business = row?.businessName?.trim() || null;
  return {
    db, on, bookingOn: on && clinic.onlineEnabled && at?.online !== false, showPrices: clinic.onlineShowPrices,
    /** The clinic these pages are for, and the same again only while it has pages of its own: what links to them have to say. */
    home, own: at?.id ?? null, business,
    name: at ? at.name.trim() || business : business, phone: at ? at.phone : row?.businessPhone?.trim() || null, address: at ? at.address : row?.businessAddress?.trim() || null,
    logo: logo ? `/book/image/${logo.id}` : null, options: readOptions(clinic.options),
  };
});
/** What the pages for people without an account all start from. Nothing in it is private. */
export const publicClinic = (wanted?: string | null) => published(wanted ?? null);
export type PublicClinic = Awaited<ReturnType<typeof publicClinic>>;

/** The same, or a refusal while the clinic is switched off. */
export async function openClinic(wanted?: string | null): Promise<PublicClinic> {
  const clinic = await publicClinic(wanted);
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
