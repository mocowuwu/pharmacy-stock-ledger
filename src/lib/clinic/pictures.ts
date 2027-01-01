import { and, eq, isNotNull, isNull, or, type SQL } from "drizzle-orm";
import { clinicImages } from "@/db/schema";
import { settingsOf } from "@/lib/branches/separate";

/**
 * The pictures in use at a clinic. A logo, a gallery and the card designs go with
 * the clinic's settings; a person's or a category's goes with whoever it shows.
 */
export const picturesOf = (at: string): SQL =>
  and(isNull(clinicImages.removedAt), or(isNotNull(clinicImages.ownerId), eq(clinicImages.branchId, settingsOf(at))))!;
