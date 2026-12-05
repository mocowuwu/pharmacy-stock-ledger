import { pgEnum } from "drizzle-orm/pg-core";
import {
  ACCOUNT_KINDS,
  ALERT_SEVERITIES,
  ATTENDANCE_DEVICE_STATUSES,
  ATTENDANCE_FLAG_KINDS,
  ALERT_TYPES,
  BATCH_STATUSES,
  DEVICE_ROLES,
  DOSAGE_FORMS,
  DRUG_CLASSES,
  HISTORY_IMPORT_STATUSES,
  MOVEMENT_TYPES,
  OFFLINE_REVIEW_KINDS,
  OVERTIME_KINDS,
  OVERTIME_STATUSES,
  PANEL_STATUSES,
  PAYMENT_METHODS,
} from "@/lib/catalogue/enums";

export {
  RESTRICTED_DRUG_CLASSES,
  REGISTER_DRUG_CLASSES,
} from "@/lib/catalogue/enums";

/**
 * Every enum stores a stable key, never display text. Labels for both locales
 * live in the i18n message catalogues, so renaming a label is a translation
 * change and never a data migration.
 */

/**
 * Indonesian drug classification. Legally meaningful and printed as a symbol on
 * every box, which is why this replaced the generic `is_controlled` boolean:
 * it gates who may dispense what, drives the narkotika register, and is the
 * field a future prescription module branches on.
 */
export const drugClass = pgEnum("drug_class", DRUG_CLASSES);


export const dosageForm = pgEnum("dosage_form", DOSAGE_FORMS);

export const itemStatus = pgEnum("item_status", ["active", "archived"]);

/**
 * Only `active` batches are sellable. `quarantined` covers returned stock and
 * anything pulled pending a decision; `expired` is set automatically.
 */
export const batchStatus = pgEnum("batch_status", BATCH_STATUSES);

/**
 * Every reason a batch quantity can change. `opening` is distinguished from
 * `receive` so the go-live count is identifiable forever after.
 */
export const movementType = pgEnum("movement_type", MOVEMENT_TYPES);

export const saleStatus = pgEnum("sale_status", ["completed", "voided"]);

/** QRIS is included because it is ubiquitous in Indonesia. */
export const paymentMethod = pgEnum("payment_method", PAYMENT_METHODS);

export const userStatus = pgEnum("user_status", ["active", "suspended"]);

export const locale = pgEnum("locale", ["id", "en"]);

export const alertType = pgEnum("alert_type", ALERT_TYPES);

export const alertSeverity = pgEnum("alert_severity", ALERT_SEVERITIES);

export const alertStatus = pgEnum("alert_status", [
  "open",
  "acknowledged",
  "snoozed",
  "resolved",
]);

/** Whether the stored sale price already contains PPN. */
export const taxMode = pgEnum("tax_mode", ["inclusive", "exclusive"]);

export const panelStatus = pgEnum("panel_status", PANEL_STATUSES);

/** Whether an imported block of past sales still counts in the reports. */
export const historyImportStatus = pgEnum("history_import_status", HISTORY_IMPORT_STATUSES);

export const countStatus = pgEnum("count_status", [
  "draft",
  "counting",
  "review",
  "posted",
  "cancelled",
]);

export const deviceRole = pgEnum("device_role", DEVICE_ROLES);

export const offlineReviewKind = pgEnum("offline_review_kind", OFFLINE_REVIEW_KINDS);

export const accountKind = pgEnum("account_kind", ACCOUNT_KINDS);

export const attendanceDeviceStatus = pgEnum("attendance_device_status", ATTENDANCE_DEVICE_STATUSES);

export const overtimeKind = pgEnum("overtime_kind", OVERTIME_KINDS);

export const overtimeStatus = pgEnum("overtime_status", OVERTIME_STATUSES);

export const attendanceFlagKind = pgEnum("attendance_flag_kind", ATTENDANCE_FLAG_KINDS);
