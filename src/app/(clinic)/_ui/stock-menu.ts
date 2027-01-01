import { can, canAny, type Grant, type Permission } from "@/lib/auth/permissions";
import type { ModuleFlags, ModuleKey } from "@/lib/catalogue/modules";

/**
 * Everything the Products section holds: the whole of the pharmacy's stock
 * work, in the clinic. Like every menu it only shows what an account may open;
 * each screen and each action asks for itself. A module the owner switched off
 * leaves this menu too, and its screen still answers at its address.
 */
export type StockEntry = { key: string; href: string; permissions: Permission[]; module?: ModuleKey; /** Only where there is another shelf to send to. */ several?: boolean; /** One of the pharmacy's reports, by the name its words are under. */ report?: string };

const at = "/clinic/products";
export const STOCK_MENU: Array<{ key: string; items: StockEntry[] }> = [
  {
    key: "stock", items: [
      { key: "list", href: at, permissions: ["items.view"] },
      { key: "receive", href: `${at}/receive`, permissions: ["batches.receive"] },
      { key: "transfers", href: `${at}/transfers`, permissions: ["stock.transfer"], several: true },
      { key: "counts", href: `${at}/counts`, permissions: ["stock.count"], module: "counts" },
      { key: "dispose", href: `${at}/dispose`, permissions: ["stock.dispose"], module: "dispose" },
      { key: "alerts", href: `${at}/alerts`, permissions: ["alerts.view"] },
    ],
  },
  {
    key: "ordering", items: [
      { key: "toOrder", href: "/clinic/orders", permissions: ["clinic.manage"] },
      { key: "open", href: "/clinic/orders?show=open", permissions: ["clinic.manage"] },
      { key: "complete", href: "/clinic/orders?show=complete", permissions: ["clinic.manage"] },
      { key: "suppliers", href: `${at}/suppliers`, permissions: ["items.view"], module: "suppliers" },
    ],
  },
  {
    key: "sales", items: [
      { key: "sales", href: `${at}/sales`, permissions: ["sales.create"] },
      { key: "returns", href: `${at}/returns`, permissions: ["sales.return"], module: "returns" },
      { key: "offline", href: `${at}/offline`, permissions: ["sales.view_all"] },
      { key: "panel", href: `${at}/panel`, permissions: ["panel.view"], module: "panel" },
    ],
  },
  {
    key: "reports", items: [
      { key: "reportSales", href: `${at}/reports/sales`, report: "sales", permissions: ["reports.sales"] },
      { key: "reportMovements", href: `${at}/reports/movements`, report: "movements", permissions: ["reports.sales"] },
      { key: "reportMargin", href: `${at}/reports/margin`, report: "margin", permissions: ["reports.financial"] },
      { key: "reportValuation", href: `${at}/reports/valuation`, report: "valuation", permissions: ["reports.financial"] },
      { key: "reportExpiry", href: `${at}/reports/expiry`, report: "expiry", permissions: ["reports.financial"] },
      { key: "reportCounts", href: `${at}/reports/counts`, report: "counts", permissions: ["reports.financial"] },
      { key: "reportSuppliers", href: `${at}/reports/suppliers`, report: "suppliers", permissions: ["reports.financial"] },
      { key: "history", href: `${at}/reports/import`, permissions: ["sales.import_history"] },
    ],
  },
  {
    key: "setup", items: [
      { key: "categories", href: `${at}/categories`, permissions: ["items.view"], module: "categories" },
      { key: "rules", href: `${at}/alerts/rules`, permissions: ["alerts.configure"] },
      { key: "import", href: `${at}/import`, permissions: ["items.import"], module: "import" },
      { key: "labels", href: "/clinic/orders/labels", permissions: ["clinic.manage"] },
    ],
  },
];

/** Any one of these is a reason to have Products in the menu at all. */
export const STOCK_PERMISSIONS = [...new Set(STOCK_MENU.flatMap((g) => g.items.flatMap((i) => i.permissions)))];

export function stockMenu(grant: Grant, flags: ModuleFlags, several = false) {
  return STOCK_MENU
    .map((g) => ({ ...g, items: g.items.filter((i) => canAny(grant, i.permissions) && (!i.module || flags[i.module]) && (!i.several || several)) }))
    .filter((g) => g.items.length > 0);
}

/** Where Products opens for somebody who may not see the catalogue itself. */
export function stockHome(grant: Grant, flags: ModuleFlags) {
  return can(grant, "items.view") ? at : stockMenu(grant, flags)[0]?.items[0].href ?? "/";
}
