import { PERMISSION_GROUPS, type Permission, type PermissionGroup } from "@/lib/auth/permissions";
import type { IconName } from "../../../_ui/icons";

type Module = { key: string; icon: IconName; permissions: readonly Permission[]; pharmacy?: boolean };

/** The permissions the way the access screen lists them: module by module, the clinic's first and then the pharmacy's. */
const CLINIC: Module[] = [
  { key: "book", icon: "book", permissions: ["clinic.view", "clinic.view_all", "clinic.book"] },
  { key: "requests", icon: "requests", permissions: ["clinic.requests"] },
  { key: "clients", icon: "clients", permissions: ["clinic.clients", "clinic.balance"] },
  { key: "records", icon: "forms", permissions: ["clinic.records"] },
  { key: "checkout", icon: "checkout", permissions: ["clinic.checkout", "clinic.price", "clinic.edit_closed", "clinic.refund", "clinic.void"] },
  { key: "drawer", icon: "drawer", permissions: ["clinic.drawer"] },
  { key: "expenses", icon: "expenses", permissions: ["clinic.expenses"] },
  { key: "payroll", icon: "payroll", permissions: ["clinic.payroll"] },
  { key: "marketing", icon: "campaigns", permissions: ["clinic.marketing"] },
  { key: "reports", icon: "reports", permissions: ["clinic.reports"] },
  { key: "setup", icon: "settings", permissions: ["clinic.manage"] },
];
const PHARMACY: Record<Exclude<PermissionGroup, "clinic">, IconName> = {
  catalogue: "tag", stock: "orders", selling: "money", alerts: "bell", attendance: "time", administration: "shield",
};
export const ACCESS_MODULES: Module[] = [
  ...CLINIC,
  ...Object.entries(PHARMACY).map(([key, icon]) => ({ key, icon, permissions: PERMISSION_GROUPS[key as keyof typeof PHARMACY] as readonly Permission[], pharmacy: true })),
];
