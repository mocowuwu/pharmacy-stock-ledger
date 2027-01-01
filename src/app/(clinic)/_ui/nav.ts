import { can, canAny, type Grant, type Permission } from "@/lib/auth/permissions";
import type { ModuleFlags, ModuleKey } from "@/lib/catalogue/modules";
import { DEFAULT_LAYOUT, visibleWidgets, WIDGET_PERMISSION } from "@/lib/dashboard/widgets";
import type { IconName } from "./icons";
import { SETTINGS_PERMISSIONS } from "./settings-menu";
import { STOCK_PERMISSIONS, stockMenu } from "./stock-menu";

/**
 * The menu of the whole program: first what usually stands in the bar, then
 * what is under More, in the order the program it replaces lists them. It
 * shows what an account may open -- any one of `permissions`, or everybody
 * where there are none -- less what the owner switched off. Each screen still
 * asks for itself. `also` is for a module's screens that live at another
 * address, so the menu still shows where one is.
 *
 * A screen somebody has nothing on sends them to `/`, which is the first entry
 * of this menu. An entry must therefore never be listed for somebody its screen
 * turns away, or the two send them round in a circle: where the permissions
 * alone do not settle it, `may` does.
 */
export type NavEntry = {
  key: string; href: string; icon: IconName; permissions: readonly Permission[]; module?: ModuleKey; also?: string[];
  /** Also for whoever is on the staff list, whatever they may do. */
  staff?: boolean;
  /** Whether there is anything on the screen for them, given what is switched on. */
  may?: (grant: Grant, flags: ModuleFlags) => boolean;
};

export const NAV: NavEntry[] = [
  { key: "dashboard", href: "/clinic/dashboard", icon: "dashboard", permissions: [...new Set(Object.values(WIDGET_PERMISSION))], may: (grant, flags) => visibleWidgets(DEFAULT_LAYOUT, grant, flags).length > 0 },
  { key: "book", href: "/clinic", icon: "book", permissions: ["clinic.view"], module: "clinic", also: ["/clinic/list"] },
  { key: "checkout", href: "/clinic/checkout", icon: "checkout", permissions: ["clinic.checkout"], module: "clinic", also: ["/clinic/tickets"] },
  // Medicine over the counter, with no visit and no client to it.
  { key: "till", href: "/clinic/till", icon: "till", permissions: ["sales.create"] },
  { key: "requests", href: "/clinic/requests", icon: "requests", permissions: ["clinic.requests"], module: "clinic" },
  { key: "onlineBooking", href: "/clinic/online", icon: "bookingPage", permissions: ["clinic.manage"], module: "clinic" },
  { key: "clients", href: "/clinic/clients", icon: "clients", permissions: ["clinic.clients"], module: "clinic" },
  { key: "services", href: "/clinic/services", icon: "services", permissions: ["clinic.manage"], module: "clinic" },
  { key: "employees", href: "/clinic/employees", icon: "employees", permissions: ["clinic.manage", "users.manage"] },
  { key: "campaigns", href: "/clinic/campaigns", icon: "campaigns", permissions: ["clinic.marketing"], module: "clinic" },
  { key: "products", href: "/clinic/products", icon: "orders", permissions: STOCK_PERMISSIONS, also: ["/clinic/orders"], may: (grant, flags) => stockMenu(grant, flags).length > 0 },
  // Everybody on the book has at least their own totals in here.
  { key: "reports", href: "/clinic/reports", icon: "reports", permissions: ["clinic.view", "reports.sales", "reports.financial"], may: (grant, flags) => canAny(grant, ["reports.sales", "reports.financial"]) || (flags.clinic && can(grant, "clinic.view")) },
  { key: "attendance", href: "/clinic/attendance", icon: "attendance", permissions: ["attendance.view", "attendance.approve"] },
  { key: "schedule", href: "/clinic/employees/schedule", icon: "schedule", permissions: ["clinic.manage"] },
  { key: "timeClock", href: "/clinic/time", icon: "time", permissions: ["clinic.view", "clinic.manage"], staff: true },
  { key: "payroll", href: "/clinic/payroll", icon: "payroll", permissions: ["clinic.payroll"] },
  { key: "giftCards", href: "/clinic/gift-cards", icon: "giftCards", permissions: ["clinic.checkout"], module: "clinic" },
  { key: "memberships", href: "/clinic/memberships", icon: "memberships", permissions: ["clinic.checkout"], module: "clinic" },
  { key: "tips", href: "/clinic/tips", icon: "tips", permissions: ["clinic.payroll"], module: "clinic" },
  { key: "packages", href: "/clinic/packages", icon: "packages", permissions: ["clinic.manage"], module: "clinic" },
  { key: "resources", href: "/clinic/rooms", icon: "resources", permissions: ["clinic.manage"], module: "clinic" },
  { key: "activity", href: "/clinic/activity", icon: "activity", permissions: ["audit.view"] },
  { key: "consults", href: "/clinic/consults", icon: "device", permissions: ["clinic.view"], module: "clinic" },
  { key: "expenses", href: "/clinic/expenses", icon: "expenses", permissions: ["clinic.expenses"] },
  { key: "drawer", href: "/clinic/drawer", icon: "drawer", permissions: ["clinic.drawer"], module: "clinic" },
  { key: "forms", href: "/clinic/forms", icon: "forms", permissions: ["clinic.view"], module: "clinic" },
  { key: "reviews", href: "/clinic/reviews", icon: "reviews", permissions: ["clinic.marketing"], module: "clinic" },
  { key: "promotions", href: "/clinic/promotions", icon: "promotions", permissions: ["clinic.manage"], module: "clinic" },
  { key: "settings", href: "/clinic/settings", icon: "settings", permissions: SETTINGS_PERMISSIONS },
  // It gives nobody anything their account does not already have.
  { key: "app", href: "/clinic/app", icon: "phone", permissions: [] },
];

/** The part of the menu one account sees. */
export function myNav(grant: Grant, flags: ModuleFlags, onStaff = false): NavEntry[] {
  return NAV.filter((e) => (e.permissions.length === 0 || canAny(grant, e.permissions) || (e.staff && onStaff)) && (!e.module || flags[e.module]) && (!e.may || e.may(grant, flags)));
}

/** What stands in the bar until the owner chooses. */
export const USUAL_BAR = ["dashboard", "book", "checkout", "requests", "onlineBooking", "clients", "services", "employees", "campaigns"];
/** As many as the bar has room for before More. */
const ROOM = USUAL_BAR.length;

/**
 * The usual bar for whoever has these entries. Somebody with only a few of the
 * usual ones gets the rest of the room filled from their own menu, in its
 * order, so a cashier finds the till and Products there and not under More.
 */
function usualBar<T extends { key: string }>(entries: readonly T[]): T[] {
  const usual = entries.filter((e) => USUAL_BAR.includes(e.key));
  const others = entries.filter((e) => !USUAL_BAR.includes(e.key) && e.key !== "app");
  const chosen = new Set([...usual, ...others.slice(0, Math.max(0, ROOM - usual.length))]);
  return entries.filter((e) => chosen.has(e));
}

/** Splits the menu into the bar, in the chosen order, and what is under More. Keys that no longer exist are passed over. */
export function splitNav<T extends { key: string }>(entries: readonly T[], bar: readonly string[] | null) {
  const chosen = (bar ?? []).flatMap((key) => entries.find((e) => e.key === key) ?? []);
  // Somebody who may open none of the chosen ones still gets a bar.
  const main = chosen.length ? chosen : usualBar(entries);
  return { main, more: entries.filter((e) => !main.includes(e)) };
}
