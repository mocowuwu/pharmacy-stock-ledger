import { can, type Grant, type Permission } from "@/lib/auth/permissions";
import type { ModuleFlags, ModuleKey } from "@/lib/catalogue/modules";

/**
 * The dashboard widget catalogue, and the rules for turning an account's saved
 * layout into what it actually sees.
 *
 * Pure on purpose (no database, no session): the same split as `src/lib/stock`.
 *
 * **A layout is a choice of what to show, never a grant.** `visibleWidgets`
 * drops any widget the account has no permission for, and the page fetches data
 * only for what survives -- so the owner listing "takings" on a cashier's
 * dashboard who cannot see sales shows nothing and reads nothing.
 */

export const WIDGETS = [
  "panel_waiting",
  "clinic_productivity",
  "clinic_sales",
  "clinic_types",
  "clinic_benchmarks",
  "clinic_leaderboard",
  "clinic_counts",
  "clinic_retention",
  "clinic_visits",
  "appointments_today",
  "birthdays",
  "attendance_today",
  "alerts_summary",
  "takings_today",
  "sales_period",
  "sales_chart",
  "busy_hours",
  "top_products",
  "payment_mix",
  "cashier_sales",
  "expiry_calendar",
  "stock_health",
  "alerts_worklist",
  "recent_sales",
  "money_overview",
  "catalogue_counts",
] as const;

export type WidgetKey = (typeof WIDGETS)[number];

/**
 * The permission an account needs for the widget to render for it.
 *
 * The split follows the reports: what the till already shows a cashier
 * (today's takings, the daily line, their own receipts) needs `sales.create`;
 * who sold what and how it was paid needs `reports.sales`; anything with a
 * cost price in it needs `reports.financial`.
 */
export const WIDGET_PERMISSION: Record<WidgetKey, Permission> = {
  panel_waiting: "panel.approve",
  clinic_productivity: "clinic.reports",
  clinic_sales: "clinic.reports",
  clinic_types: "clinic.reports",
  clinic_benchmarks: "clinic.reports",
  clinic_leaderboard: "clinic.reports",
  clinic_counts: "clinic.reports",
  clinic_retention: "clinic.reports",
  clinic_visits: "clinic.reports",
  appointments_today: "clinic.view",
  birthdays: "clinic.clients",
  attendance_today: "attendance.view",
  alerts_summary: "alerts.view",
  takings_today: "sales.create",
  sales_period: "sales.create",
  sales_chart: "sales.create",
  busy_hours: "reports.sales",
  top_products: "reports.sales",
  payment_mix: "reports.sales",
  cashier_sales: "reports.sales",
  expiry_calendar: "alerts.view",
  stock_health: "alerts.view",
  alerts_worklist: "alerts.view",
  recent_sales: "sales.create",
  money_overview: "reports.financial",
  catalogue_counts: "items.view",
};

/** A widget about a part of the program the owner can switch off goes with it. */
export const WIDGET_MODULE: Partial<Record<WidgetKey, ModuleKey>> = {
  panel_waiting: "panel",
  clinic_productivity: "clinic",
  clinic_sales: "clinic",
  clinic_types: "clinic",
  clinic_benchmarks: "clinic",
  clinic_leaderboard: "clinic",
  clinic_counts: "clinic",
  clinic_retention: "clinic",
  clinic_visits: "clinic",
  appointments_today: "clinic",
  birthdays: "clinic",
};

/** How many of a row's four columns. */
export type Span = 1 | 2 | 3 | 4;

/**
 * How much of the row a widget takes where the dashboard is wide enough for
 * four columns. A narrower screen gives it less, down to the whole width.
 */
export const WIDGET_SIZE: Record<WidgetKey, Span> = {
  panel_waiting: 4,
  clinic_productivity: 1,
  clinic_sales: 2,
  clinic_types: 1,
  clinic_benchmarks: 1,
  clinic_leaderboard: 1,
  clinic_counts: 2,
  clinic_retention: 2,
  clinic_visits: 2,
  appointments_today: 2,
  birthdays: 2,
  attendance_today: 2,
  alerts_summary: 4,
  takings_today: 4,
  sales_period: 4,
  sales_chart: 4,
  busy_hours: 2,
  top_products: 2,
  payment_mix: 2,
  cashier_sales: 2,
  expiry_calendar: 2,
  stock_health: 2,
  alerts_worklist: 2,
  recent_sales: 2,
  money_overview: 4,
  catalogue_counts: 4,
};

/**
 * Lays the visible widgets out in rows of four columns.
 *
 * The last widget of a row that has room left over -- the next one does not
 * fit, or there is none -- is widened to the end of the row instead of sitting
 * beside a hole. Worked out here rather than left to the grid, because which
 * widgets survive depends on the account's permissions and a cashier's
 * dashboard must not look like the owner's with pieces missing.
 */
export function layoutSpans(layout: readonly WidgetKey[]): Array<{ key: WidgetKey; span: Span }> {
  const placed: Array<{ key: WidgetKey; span: Span }> = [];
  let used = 0;
  const close = () => {
    const last = placed.at(-1);
    if (last && used > 0) last.span = (last.span + 4 - used) as Span;
    used = 0;
  };
  for (const key of layout) {
    const span = WIDGET_SIZE[key];
    if (used + span > 4) close();
    placed.push({ key, span });
    used = (used + span) % 4;
  }
  close();
  return placed;
}

/**
 * What an account sees until the owner sets its dashboard: everything, in this
 * order, filtered by permission. An account the owner has arranged keeps the
 * list it was given -- a widget added in a later version appears there only
 * when the owner adds it.
 */
export const DEFAULT_LAYOUT: readonly WidgetKey[] = WIDGETS;

const WIDGET_SET: ReadonlySet<string> = new Set(WIDGETS);

export function isWidgetKey(value: string): value is WidgetKey {
  return WIDGET_SET.has(value);
}

export type LayoutRefusal = "unknown_widget" | "duplicate_widget" | "not_owner";

/**
 * Whether a layout may be saved. Only the owner sets dashboards; and a list
 * naming a widget that does not exist, or one twice, is a bug in the caller
 * rather than a preference.
 */
export function refusalToSaveLayout(
  actor: { isOwner: boolean },
  widgets: readonly string[],
): LayoutRefusal | null {
  if (!actor.isOwner) return "not_owner";
  const seen = new Set<string>();
  for (const key of widgets) {
    if (!isWidgetKey(key)) return "unknown_widget";
    if (seen.has(key)) return "duplicate_widget";
    seen.add(key);
  }
  return null;
}

/**
 * Reads a stored list defensively. A widget retired in a later version must
 * not break the page of an account that still lists it, so unknown and
 * repeated keys are dropped rather than refused. `null` is the default layout.
 */
export function resolveLayout(stored: unknown): WidgetKey[] {
  if (!Array.isArray(stored)) return [...DEFAULT_LAYOUT];
  const seen = new Set<WidgetKey>();
  for (const key of stored) {
    if (typeof key === "string" && isWidgetKey(key)) seen.add(key);
  }
  return [...seen];
}

/**
 * The layout, in order, minus whatever this account may not see and, given the
 * switches, whatever belongs to a part that is switched off.
 */
export function visibleWidgets(layout: readonly WidgetKey[], grant: Grant, flags?: ModuleFlags): WidgetKey[] {
  return layout.filter((key) => {
    const part = WIDGET_MODULE[key];
    return can(grant, WIDGET_PERMISSION[key]) && (!flags || !part || flags[part]);
  });
}
