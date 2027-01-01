import type { Permission } from "@/lib/auth/permissions";
import { addDays, today } from "@/lib/format/date";
import { isReportDay, PRESETS, resolveRange } from "@/lib/reports/catalogue";

/**
 * The clinic's report library: what there is, where it is filed, what it can be
 * narrowed by and who may open it.
 *
 * Plain data, no database: the list, the page, the download and the employee's
 * own settings all read it. Being named here is not a grant -- `mayOpen` is,
 * and `openReport` in the DAL asks it for the screen and the file alike.
 */

export const REPORT_CATEGORIES = [
  "sales", "clients", "services", "products", "employees", "giftCards", "online", "accounting", "marketing",
] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

/** `ahead` looks forward from today, `now` is how things stand and takes no dates. */
export type ReportPeriod = "past" | "ahead" | "now";
export type ReportFilter = "employee" | "category" | "itemCategory";
type Entry = {
  category: ReportCategory; period?: ReportPeriod; filters?: readonly ReportFilter[]; needs?: readonly Permission[];
  /** About something all the clinics share -- clients, balances, one payroll -- so it is not narrowed to one of them unless they are kept separate. */
  shared?: boolean;
};

const STAFF = ["employee"] as const;
const COST = ["clinic.reports", "reports.financial"] as const;

const entries = {
  sales_totals: { category: "sales", filters: STAFF },
  sales_by_day: { category: "sales", filters: STAFF },
  sales_by_weekday: { category: "sales", filters: STAFF },
  sales_by_hour: { category: "sales", filters: STAFF },
  sales_by_week: { category: "sales", filters: STAFF },
  sales_by_month: { category: "sales", filters: STAFF },
  sales_by_employee_category: { category: "sales", filters: STAFF },
  sales_by_city: { category: "sales", filters: STAFF },
  sales_by_postcode: { category: "sales", filters: STAFF },
  open_tickets: { category: "sales", period: "now", filters: STAFF },
  forecast: { category: "sales", period: "ahead", filters: STAFF },
  // Their own figures, so seeing your own column is enough.
  my_totals: { category: "sales", needs: ["clinic.view"] },
  product_share: { category: "sales", filters: STAFF },
  promotions: { category: "sales" },
  ticket_referrals: { category: "sales", filters: STAFF },
  deposits: { category: "sales" },
  memberships: { shared: true, category: "sales" },
  package_sales: { category: "sales", filters: STAFF },
  ended_tickets: { category: "sales", filters: STAFF },

  history_sales: { category: "sales" },
  history_items: { category: "services" },
  history_staff: { category: "employees" },

  new_clients: { shared: true, category: "clients" },
  new_client_survey: { category: "clients", filters: STAFF },
  client_spending: { category: "clients", filters: STAFF },
  items_sold: { category: "clients", filters: STAFF },
  not_returning: { shared: true, category: "clients", period: "now" },
  no_shows: { category: "clients", filters: STAFF },
  balances: { shared: true, category: "clients", period: "now" },
  points: { shared: true, category: "clients", period: "now" },
  heard_from: { shared: true, category: "clients" },
  client_referrals: { shared: true, category: "clients" },
  bad_contacts: { shared: true, category: "clients", period: "now" },
  cancelled_online: { category: "clients", filters: STAFF },

  service_statistics: { category: "services", filters: ["employee", "category"] },
  services_by_category: { category: "services", filters: STAFF },
  services_by_category_day: { category: "services", filters: ["employee", "category"] },
  prepaid_balances: { shared: true, category: "services", period: "now" },

  product_statistics: { category: "products", filters: ["employee", "itemCategory"] },
  products_by_category: { category: "products", filters: STAFF },
  shelf_by_supplier: { category: "products", period: "now" },
  supplies_used: { category: "products" },

  performance: { category: "employees", filters: STAFF },
  percentage_booked: { category: "employees", filters: STAFF },
  hours_by_category: { category: "employees", filters: STAFF },
  employee_clients: { category: "employees", filters: STAFF },
  hours_worked: { shared: true, category: "employees", filters: STAFF },
  tips: { category: "employees", filters: STAFF },
  returns: { category: "employees", filters: STAFF },
  commission: { shared: true, category: "employees", filters: STAFF, needs: ["clinic.payroll"] },

  gift_sales: { category: "giftCards" },
  gift_sales_by_month: { category: "giftCards" },
  gift_redeemed: { category: "giftCards" },
  gift_redeemed_by_month: { category: "giftCards" },
  gift_unused: { shared: true, category: "giftCards" },
  gift_outstanding: { shared: true, category: "giftCards", period: "now" },

  online_income: { category: "online", filters: STAFF },
  online_by_employee: { category: "online", filters: STAFF },
  online_clients: { category: "online" },

  expenses: { category: "accounting", needs: ["clinic.expenses"] },
  profit_loss: { category: "accounting", needs: COST },
  ledger: { category: "accounting", needs: COST },

  campaign_results: { shared: true, category: "marketing" },
} as const satisfies Record<string, Entry>;

export type ClinicReportKey = keyof typeof entries;
export const CLINIC_REPORTS = Object.keys(entries) as ClinicReportKey[];
export const reportEntry = (key: ClinicReportKey): Required<Entry> => {
  const entry: Entry = entries[key];
  return { period: "past", filters: [], needs: ["clinic.reports"], shared: false, ...entry };
};
export const isClinicReport = (key: string): key is ClinicReportKey => Object.hasOwn(entries, key);

/** Where a line of the sales totals is taken apart. */
export const DETAILS: Readonly<Partial<Record<string, ClinicReportKey>>> = {
  services: "service_statistics", packages: "package_sales", memberships: "memberships", products: "product_statistics", serviceReturns: "returns", productReturns: "returns",
  discount: "promotions", giftCards: "gift_sales", withheldTips: "tips", directTips: "tips", depositsTaken: "deposits", depositsKept: "deposits",
};

export const AHEAD = ["7a", "30a", "90a"] as const;
export const presetsOf = (period: ReportPeriod): readonly string[] => (period === "past" ? PRESETS : period === "ahead" ? AHEAD : []);

/** The days a report covers, from its address. Anything unreadable falls back to the usual window. */
export function resolvePeriod(period: ReportPeriod, input: { preset?: string; from?: string; to?: string }): { from: string; to: string; preset: string } {
  const now = today();
  if (period === "now") return { from: now, to: now, preset: "now" };
  if (period === "past" || (isReportDay(input.from) && isReportDay(input.to))) return resolveRange(input);
  const preset = AHEAD.find((x) => x === input.preset) ?? "30a";
  return { from: now, to: addDays(now, Number.parseInt(preset, 10) - 1), preset };
}

/**
 * Whether an account may open a report: the permissions it needs, and the
 * person's own list when the clinic has given them one. The list only takes
 * away -- naming a report on it grants nothing the permissions do not.
 */
export function mayOpen(key: ClinicReportKey, holds: (permission: Permission) => boolean, own: readonly string[] | null): boolean {
  if (!reportEntry(key).needs.every(holds)) return false;
  return own == null || key === "my_totals" || own.includes(key);
}
