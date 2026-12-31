/**
 * The permission catalogue.
 *
 * Owners hold every permission implicitly and are never listed in
 * `user_permissions`. Everyone else holds exactly what has been ticked for
 * them: templates below are a starting point when creating an account, not a
 * fixed role, and every box stays individually editable afterwards.
 */

export const PERMISSION_GROUPS = {
  catalogue: [
    "items.view",
    "items.create",
    "items.edit",
    "items.set_price",
    "items.archive",
    "items.import",
  ],
  stock: [
    "batches.receive",
    "batches.edit",
    "stock.adjust",
    "stock.dispose",
    "stock.count",
    // Sends stock to another of the business's clinics, and receives what arrives.
    "stock.transfer",
    "suppliers.manage",
    "panel.view",
    "panel.create",
    "panel.void",
    "panel.approve",
  ],
  selling: [
    "sales.create",
    "sales.discount",
    "sales.price_override",
    "sales.batch_override",
    "sales.return",
    "sales.void",
    "sales.view_all",
    "sales.import_history",
  ],
  alerts: ["alerts.view", "alerts.manage", "alerts.configure"],
  // Staff attendance (the Confi-D app). Seeing who is in; setting up clinics,
  // shifts and attendee accounts; deciding phones, overtime and flags.
  attendance: ["attendance.view", "attendance.manage", "attendance.approve"],
  // The clinic. Seeing the book is seeing your own column; everybody's needs
  // `view_all`. Records hold health data, so they are apart from the contact
  // details the front desk works with. Selling a pharmacy item at the clinic's
  // checkout still needs `sales.create`, undoing one `sales.void`, and giving
  // one back `sales.return`.
  clinic: [
    "clinic.view",
    "clinic.view_all",
    "clinic.book",
    "clinic.requests",
    "clinic.clients",
    "clinic.records",
    "clinic.checkout",
    "clinic.price",
    "clinic.void",
    "clinic.refund",
    "clinic.edit_closed",
    "clinic.balance",
    "clinic.drawer",
    "clinic.expenses",
    "clinic.payroll",
    "clinic.marketing",
    "clinic.reports",
    "clinic.manage",
  ],
  administration: [
    "reports.sales",
    "reports.financial",
    "narkotika.manage",
    "users.manage",
    "settings.manage",
    "audit.view",
  ],
} as const;

export type PermissionGroup = keyof typeof PERMISSION_GROUPS;

export const ALL_PERMISSIONS = Object.values(PERMISSION_GROUPS).flat();

export type Permission = (typeof PERMISSION_GROUPS)[PermissionGroup][number];

const PERMISSION_SET: ReadonlySet<string> = new Set(ALL_PERMISSIONS);

export function isPermission(value: string): value is Permission {
  return PERMISSION_SET.has(value);
}

/**
 * Permissions that expose cost prices, margins and stock valuation -- what the
 * pharmacy pays and what it makes. Off for managers by default: it is the
 * information most owners would rather not have visible on the shop floor.
 */
export const FINANCIAL_PERMISSIONS: readonly Permission[] = ["reports.financial"];

/**
 * Permissions only an owner should normally hold. Not enforced as a rule --
 * the owner can grant any of these to anyone -- but the users screen warns
 * before handing them out.
 */
export const SENSITIVE_PERMISSIONS: readonly Permission[] = [
  "reports.financial",
  "narkotika.manage",
  "users.manage",
  "settings.manage",
  "audit.view",
  "items.import",
  // Deciding whether a Panel order counts is the control the approval switch
  // exists for; held by too many people it stops being one.
  "panel.approve",
  // Imported history lands in every revenue and margin figure, so a wrong file
  // changes what the owner reads about their own business.
  "sales.import_history",
  // Whoever sets what counts as urgent decides what everyone else is told to
  // look at; a rule switched off is a warning nobody receives.
  "alerts.configure",
  // Sets attendee passwords and where their perimeter is drawn.
  "attendance.manage",
  // Lets a phone check in for someone, and decides whose overtime is paid.
  "attendance.approve",
  // Patients' diagnoses, photos and signed consents.
  "clinic.records",
  // Puts money on a client's account with no sale behind it.
  "clinic.balance",
  // Everybody's wages, hours and commission.
  "clinic.payroll",
];

/**
 * Starting points offered when creating an account. Chosen to match how the
 * work actually divides: a cashier sells but does not price, a stock clerk
 * receives and counts but does not sell, a manager does both but does not see
 * margins or touch accounts.
 */
export const PERMISSION_TEMPLATES = {
  cashier: [
    "items.view",
    "sales.create",
    "sales.batch_override",
    "alerts.view",
  ],
  stock_clerk: [
    "items.view",
    "items.create",
    "items.edit",
    "batches.receive",
    "stock.adjust",
    "stock.dispose",
    "stock.count",
    "stock.transfer",
    "suppliers.manage",
    "alerts.view",
    "alerts.manage",
  ],
  manager: [
    "items.view",
    "items.create",
    "items.edit",
    "items.set_price",
    "items.archive",
    "batches.receive",
    "batches.edit",
    "stock.adjust",
    "stock.dispose",
    "stock.count",
    "stock.transfer",
    "suppliers.manage",
    "sales.create",
    "sales.discount",
    "sales.price_override",
    "sales.batch_override",
    "sales.return",
    "sales.void",
    "sales.view_all",
    "alerts.view",
    "alerts.manage",
    "reports.sales",
  ],
  front_desk: [
    "clinic.view",
    "clinic.view_all",
    "clinic.book",
    "clinic.requests",
    "clinic.clients",
    "clinic.checkout",
    "clinic.drawer",
    "items.view",
    "sales.create",
  ],
  // A doctor or therapist: their own day, their clients, what they did.
  provider: ["clinic.view", "clinic.clients", "clinic.records"],
  clinic_manager: [
    "clinic.view",
    "clinic.view_all",
    "clinic.book",
    "clinic.requests",
    "clinic.clients",
    "clinic.checkout",
    "clinic.price",
    "clinic.void",
    "clinic.refund",
    "clinic.edit_closed",
    "clinic.drawer",
    "clinic.expenses",
    "clinic.marketing",
    "clinic.reports",
    "clinic.manage",
    "items.view",
    "sales.create",
    "sales.void",
    "sales.return",
    "sales.view_all",
  ],
} as const satisfies Record<string, readonly Permission[]>;

export type PermissionTemplate = keyof typeof PERMISSION_TEMPLATES;

/** What a signed-in user may do. Owners short-circuit every check. */
export type Grant = { isOwner: boolean; permissions: ReadonlySet<string> };

export function can(grant: Grant, permission: Permission): boolean {
  return grant.isOwner || grant.permissions.has(permission);
}

export function canAny(grant: Grant, permissions: readonly Permission[]): boolean {
  return grant.isOwner || permissions.some((p) => grant.permissions.has(p));
}

export function canAll(grant: Grant, permissions: readonly Permission[]): boolean {
  return grant.isOwner || permissions.every((p) => grant.permissions.has(p));
}
