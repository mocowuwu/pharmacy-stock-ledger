import type { Permission } from "@/lib/auth/permissions";
import type { IconName } from "./icons";
import { STOCK_PERMISSIONS } from "./stock-menu";

/**
 * Every module of the clinic: first the ones that usually stand in the bar,
 * then what is under More, in the order the program it replaces lists them.
 * `also` is for a module's screens that live at another address, so the menu
 * still shows where one is.
 */
export type NavEntry = { key: string; href: string; icon: IconName; permissions: Permission[]; also?: string[] };

export const NAV: NavEntry[] = [
  { key: "dashboard", href: "/clinic/dashboard", icon: "dashboard", permissions: ["clinic.reports"] },
  { key: "book", href: "/clinic", icon: "book", permissions: ["clinic.view"], also: ["/clinic/list"] },
  { key: "checkout", href: "/clinic/checkout", icon: "checkout", permissions: ["clinic.checkout"], also: ["/clinic/tickets"] },
  { key: "requests", href: "/clinic/requests", icon: "requests", permissions: ["clinic.requests"] },
  { key: "onlineBooking", href: "/clinic/online", icon: "bookingPage", permissions: ["clinic.manage"] },
  { key: "clients", href: "/clinic/clients", icon: "clients", permissions: ["clinic.clients"] },
  { key: "services", href: "/clinic/services", icon: "services", permissions: ["clinic.manage"] },
  { key: "employees", href: "/clinic/employees", icon: "employees", permissions: ["clinic.manage"] },
  { key: "campaigns", href: "/clinic/campaigns", icon: "campaigns", permissions: ["clinic.marketing"] },
  // Everybody has at least their own totals in here.
  { key: "reports", href: "/clinic/reports", icon: "reports", permissions: ["clinic.view"] },
  { key: "products", href: "/clinic/products", icon: "orders", permissions: STOCK_PERMISSIONS, also: ["/clinic/orders"] },
  { key: "schedule", href: "/clinic/employees/schedule", icon: "schedule", permissions: ["clinic.manage"] },
  { key: "giftCards", href: "/clinic/gift-cards", icon: "giftCards", permissions: ["clinic.checkout"] },
  { key: "payroll", href: "/clinic/payroll", icon: "payroll", permissions: ["clinic.payroll"] },
  { key: "memberships", href: "/clinic/memberships", icon: "memberships", permissions: ["clinic.checkout"] },
  { key: "tips", href: "/clinic/tips", icon: "tips", permissions: ["clinic.payroll"] },
  { key: "timeClock", href: "/clinic/time", icon: "time", permissions: ["clinic.view"] },
  { key: "packages", href: "/clinic/packages", icon: "packages", permissions: ["clinic.manage"] },
  { key: "resources", href: "/clinic/rooms", icon: "resources", permissions: ["clinic.manage"] },
  { key: "activity", href: "/clinic/activity", icon: "activity", permissions: ["audit.view"] },
  { key: "consults", href: "/clinic/consults", icon: "device", permissions: ["clinic.view"] },
  { key: "expenses", href: "/clinic/expenses", icon: "expenses", permissions: ["clinic.expenses"] },
  { key: "drawer", href: "/clinic/drawer", icon: "drawer", permissions: ["clinic.drawer"] },
  { key: "forms", href: "/clinic/forms", icon: "forms", permissions: ["clinic.view"] },
  { key: "reviews", href: "/clinic/reviews", icon: "reviews", permissions: ["clinic.marketing"] },
  { key: "promotions", href: "/clinic/promotions", icon: "promotions", permissions: ["clinic.manage"] },
  { key: "settings", href: "/clinic/settings", icon: "settings", permissions: ["clinic.manage"] },
];

/** What stands in the bar until the owner chooses. */
export const USUAL_BAR = ["dashboard", "book", "checkout", "requests", "onlineBooking", "clients", "services", "employees", "campaigns"];

/** Splits the menu into the bar, in the chosen order, and what is under More. Keys that no longer exist are passed over. */
export function splitNav<T extends { key: string }>(entries: readonly T[], bar: readonly string[] | null) {
  const pick = (keys: readonly string[]) => keys.flatMap((key) => entries.find((e) => e.key === key) ?? []);
  // Somebody who may open none of the chosen ones still gets a bar.
  const chosen = pick(bar ?? USUAL_BAR);
  const main = chosen.length ? chosen : pick(USUAL_BAR);
  return { main, more: entries.filter((e) => !main.includes(e)) };
}
