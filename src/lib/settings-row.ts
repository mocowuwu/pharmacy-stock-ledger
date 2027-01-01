import { cache } from "react";
import { eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { settings } from "@/db/schema";
import { adoptPharmacyTimezone } from "@/lib/format/date";

/**
 * The settings row, read once per page however many parts of it ask.
 *
 * `cache` lasts for one render and no longer: a server action always reads the
 * row as it stands, and the page drawn after a save starts with nothing kept.
 * Who may see it is the caller's to have decided -- `getSettings` for staff,
 * `publicClinic` for what the clinic's public pages show.
 */
export const settingsRow = cache(async (db: Database) => {
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  adoptPharmacyTimezone(row?.timezone);
  return row;
});
