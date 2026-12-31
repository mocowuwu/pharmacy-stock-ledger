/**
 * Enum values as plain data, with no database imports.
 *
 * The schema builds its `pgEnum`s from these, so there is one source of truth,
 * and forms can render the options without pulling drizzle's pg-core into the
 * browser bundle.
 *
 * Values are stable keys. Their labels live in the message catalogues, so
 * renaming a label is a translation change and never a data migration.
 */

export const DRUG_CLASSES = [
  "bebas",
  "bebas_terbatas",
  "keras",
  "owa",
  "psikotropika",
  "narkotika",
  "jamu",
  "oht",
  "fitofarmaka",
  "alkes",
  "consumable",
] as const;
export type DrugClass = (typeof DRUG_CLASSES)[number];

export const DOSAGE_FORMS = [
  "tablet",
  "capsule",
  "syrup",
  "suspension",
  "injection",
  "infusion",
  "cream",
  "ointment",
  "gel",
  "drops",
  "spray",
  "suppository",
  "patch",
  "device",
  "other",
] as const;
export type DosageForm = (typeof DOSAGE_FORMS)[number];

export const PAYMENT_METHODS = [
  "tunai",
  "kartu_debit",
  "kartu_kredit",
  "qris",
  "transfer",
  "lainnya",
] as const;

export const MOVEMENT_TYPES = [
  "opening",
  "receive",
  "sale",
  "sale_void",
  "return",
  "adjust",
  "dispose",
  // Used up during a clinic treatment, and put back when that ticket is voided
  // because the treatment did not happen. Neither a sale nor a loss: filed
  // under either, the sales or the expiry-loss report would be wrong.
  "treatment",
  "treatment_void",
  // Between two clinics' shelves. Neither a delivery nor a loss: the business
  // holds exactly what it held before.
  "transfer_out",
  "transfer_in",
] as const;

export const BATCH_STATUSES = [
  "active",
  "quarantined",
  "expired",
  "disposed",
  "depleted",
] as const;

export const ALERT_TYPES = [
  "expired_stock",
  "out_of_stock",
  "expiring_urgent",
  "low_stock",
  "expiring_notice",
  "dead_stock",
] as const;

export const ALERT_SEVERITIES = ["critical", "warning", "notice"] as const;

/**
 * An imported block of past sales is either counted in the reports or has been
 * withdrawn. Withdrawn, not deleted: the rows stay, so the record shows what
 * was imported, by whom, and why it was taken back out.
 */
export const HISTORY_IMPORT_STATUSES = ["active", "withdrawn"] as const;
export type HistoryImportStatus = (typeof HISTORY_IMPORT_STATUSES)[number];

/**
 * Classes that may never be restocked from a return, and that require a
 * responsible pharmacist on every movement. Enforced in code rather than left
 * to a settings toggle.
 */
/**
 * What a device running the Android app is for. Only a `till` keeps an offline
 * copy of the catalogue and may sell while the server is unreachable.
 */
export const DEVICE_ROLES = ["till", "management"] as const;

/**
 * Why an offline sale landed on the review list.
 *
 * `not_posted`: the server could not book it as it stands -- the stock it
 * names is gone or has expired since -- so it waits for a manager, holding
 * everything the phone sent. `flagged`: it was booked, but something about it
 * should be looked at (a price that had changed, a cashier suspended since).
 */
export const OFFLINE_REVIEW_KINDS = ["not_posted", "flagged"] as const;

/**
 * Where a Panel entry stands. `approved` counts toward the money; `pending`
 * waits for someone above the person who recorded it, and counts for nothing
 * yet; `rejected` was refused and counts for nothing, ever.
 */
export const PANEL_STATUSES = ["approved", "pending", "rejected"] as const;

export const RESTRICTED_DRUG_CLASSES = [
  "keras",
  "owa",
  "psikotropika",
  "narkotika",
] as const;

/** Classes that will require SIPNAP register reporting once stocked. */
export const REGISTER_DRUG_CLASSES = ["psikotropika", "narkotika"] as const;

/**
 * What an account is for. `staff` work in the pharmacy and hold permissions;
 * an `attendee` only records their attendance on the Confi-D app and can never
 * hold a pharmacy permission -- the website shows them nothing but the page
 * that installs the app.
 */
export const ACCOUNT_KINDS = ["staff", "attendee"] as const;

/**
 * Where an attendee's phone stands. Every phone an attendee signs in on waits
 * for someone holding `attendance.approve`; a rejected or revoked phone is
 * refused everything and kept, never deleted.
 */
export const ATTENDANCE_DEVICE_STATUSES = ["pending", "approved", "rejected", "revoked"] as const;

/**
 * Overtime an attendee asks for. `early`: arrived before the shift and worked;
 * `late`: stayed past its end; `unscheduled`: worked on a day with no shift.
 */
export const OVERTIME_KINDS = ["early", "late", "unscheduled"] as const;

export const OVERTIME_STATUSES = ["pending", "approved", "rejected"] as const;

/**
 * What the owner is asked to look at.
 *
 * - `checkout_outside`: checked out away from the clinic.
 * - `outside_too_long`: on shift but outside the perimeter longer than the
 *   clinic allows (an hour unless the owner changed it).
 * - `no_signal`: on shift and the phone went silent for as long.
 * - `mock_location`: Android reported the position as coming from a
 *   location-faking app.
 * - `sent_late`: the phone could not reach the server at the time and sent the
 *   check-in or check-out afterwards.
 * - `no_checkout`: never checked out; closed when they next checked in.
 */
export const ATTENDANCE_FLAG_KINDS = [
  "checkout_outside",
  "outside_too_long",
  "no_signal",
  "mock_location",
  "sent_late",
  "no_checkout",
] as const;

/**
 * Never sold below zero: their registers account for every unit, and a unit the
 * books have never held cannot be accounted for.
 */
export const NEGATIVE_RESTRICTED_CLASSES = ["psikotropika", "narkotika"] as const;
