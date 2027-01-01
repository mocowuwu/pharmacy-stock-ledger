import type { Grant, Permission } from "@/lib/auth/permissions";
import { canAny } from "@/lib/auth/permissions";
import type { ModuleFlags, ModuleKey } from "@/lib/catalogue/modules";

/**
 * The written tutorials: one guide per job someone does here, each a set of
 * sections of numbered steps. The words live in the message catalogues under
 * `guides.items.<key>`; this module only says which guides exist, who they are
 * for, and which screens the "show me" tour should walk through.
 *
 * A guide is offered to whoever holds any of its permissions -- the same rule
 * the menu uses -- so a cashier's list is a cashier's list. A section can be
 * narrower than its guide: the cashier guide explains discounts only to
 * someone who may give one. Hiding a guide is a courtesy like hiding a menu
 * entry; the permissions are still what the server checks.
 *
 * A module switched off hides its guide or section too: a walkthrough of a
 * screen that is not in the menu teaches the person to look for something
 * that is not there.
 */
export type GuideSection = {
  id: string;
  /** Shown only to holders of any of these. Omitted means everyone who sees the guide. */
  permissions?: readonly Permission[];
  module?: ModuleKey;
  /** Owner-only, for things no permission grants (clearing the demo data). */
  ownerOnly?: boolean;
  /** Only worth reading once this person can open more than one clinic. */
  several?: boolean;
  tip?: boolean;
  warn?: boolean;
};

export type Guide = {
  key: string;
  icon: string;
  /** Any one of these makes the guide appear. Empty means everyone. */
  permissions: readonly Permission[];
  module?: ModuleKey;
  ownerOnly?: boolean;
  several?: boolean;
  /** Sidebar entries the on-screen tour walks through for this guide. */
  tour: readonly string[];
  /** The screen it is about, linked from the guide. */
  opens?: "/clinic" | `/clinic/${string}`;
  sections: readonly GuideSection[];
};

export const GUIDES: readonly Guide[] = [
  {
    key: "start",
    icon: "start",
    permissions: [],
    tour: [],
    sections: [
      { id: "signIn", tip: true },
      { id: "menu", tip: true },
      { id: "dashboard", permissions: ["items.view"] },
      { id: "alerts", permissions: ["alerts.view"] },
      { id: "rules", warn: true },
      { id: "locations", several: true, warn: true },
      { id: "help" },
    ],
  },
  {
    key: "setup",
    icon: "setup",
    permissions: ["settings.manage"],
    ownerOnly: true,
    tour: ["settings", "categories", "suppliers", "items", "receive", "users"],
    opens: "/clinic/settings",
    sections: [
      { id: "demo", warn: true },
      { id: "details" },
      { id: "lists", tip: true },
      { id: "catalogue" },
      { id: "opening", warn: true },
      { id: "staff" },
      { id: "count", tip: true },
    ],
  },
  {
    key: "cashier",
    icon: "sell",
    permissions: ["sales.create"],
    tour: ["sell", "sales"],
    opens: "/clinic/till",
    sections: [
      { id: "open", tip: true },
      { id: "find", tip: true },
      { id: "basket", warn: true },
      { id: "batch", tip: true },
      { id: "batchOverride", permissions: ["sales.batch_override"] },
      { id: "price", permissions: ["sales.price_override"] },
      { id: "discount", permissions: ["sales.discount"] },
      { id: "pay" },
      { id: "finish", tip: true },
      { id: "classes", warn: true },
      { id: "mistakes", warn: true },
      { id: "history" },
    ],
  },
  {
    key: "returns",
    icon: "returns",
    permissions: ["sales.return", "sales.void"],
    tour: ["sales", "returns"],
    opens: "/clinic/products/sales",
    sections: [
      { id: "which", tip: true },
      { id: "void", permissions: ["sales.void"], warn: true },
      { id: "return", permissions: ["sales.return"], module: "returns" },
      { id: "quarantine", permissions: ["sales.return"], module: "returns", warn: true },
      { id: "after", permissions: ["sales.return"], module: "returns" },
    ],
  },
  {
    key: "panel",
    icon: "panel",
    permissions: ["panel.view", "panel.create", "panel.void", "panel.approve"],
    module: "panel",
    tour: ["panel"],
    opens: "/clinic/products/panel",
    sections: [
      { id: "what", tip: true },
      { id: "enter", permissions: ["panel.create"], warn: true },
      { id: "several", permissions: ["panel.create"], tip: true },
      { id: "read" },
      { id: "approve", permissions: ["panel.approve"], tip: true },
      { id: "void", permissions: ["panel.void"], warn: true },
      { id: "export", tip: true },
    ],
  },
  {
    key: "clinic",
    icon: "clinic",
    permissions: ["clinic.view"],
    module: "clinic",
    tour: [],
    opens: "/clinic",
    sections: [
      { id: "around" },
      { id: "book", permissions: ["clinic.book"], tip: true },
      { id: "change", permissions: ["clinic.book"] },
      { id: "visit" },
      { id: "waitlist", permissions: ["clinic.book"] },
      { id: "clock" },
    ],
  },
  {
    key: "clinicCheckout",
    icon: "sell",
    permissions: ["clinic.checkout", "clinic.drawer"],
    module: "clinic",
    tour: [],
    opens: "/clinic/checkout",
    sections: [
      { id: "pay", permissions: ["clinic.checkout"], tip: true },
      { id: "scan", permissions: ["sales.create"] },
      { id: "discounts", permissions: ["clinic.checkout"] },
      { id: "held", permissions: ["clinic.checkout"], warn: true },
      { id: "group", permissions: ["clinic.checkout"] },
      { id: "wrong", permissions: ["clinic.edit_closed", "clinic.refund", "clinic.void"], warn: true },
      { id: "drawer", permissions: ["clinic.drawer"] },
    ],
  },
  {
    key: "clinicClients",
    icon: "users",
    permissions: ["clinic.clients"],
    module: "clinic",
    tour: [],
    opens: "/clinic/clients",
    sections: [
      { id: "profile" },
      { id: "balance", permissions: ["clinic.balance"] },
      { id: "records", permissions: ["clinic.records"], tip: true },
      { id: "forms" },
      { id: "merge", permissions: ["clinic.manage"], warn: true },
    ],
  },
  {
    key: "clinicOnline",
    icon: "app",
    permissions: ["clinic.requests", "clinic.book", "clinic.marketing", "clinic.manage"],
    module: "clinic",
    tour: [],
    opens: "/clinic",
    sections: [
      { id: "requests", permissions: ["clinic.requests"] },
      { id: "messages", permissions: ["clinic.book"] },
      { id: "campaigns", permissions: ["clinic.marketing"], warn: true },
      { id: "reviews", permissions: ["clinic.marketing"] },
      { id: "giftOrders", permissions: ["clinic.checkout"] },
      { id: "page", permissions: ["clinic.manage"], warn: true },
    ],
  },
  {
    key: "clinicTeam",
    icon: "users",
    permissions: ["clinic.manage", "clinic.payroll"],
    tour: [],
    opens: "/clinic/time",
    sections: [
      { id: "add", permissions: ["clinic.manage"] },
      { id: "hours", permissions: ["clinic.manage"] },
      { id: "access", permissions: ["users.manage"] },
      { id: "locations", permissions: ["clinic.manage"], several: true, tip: true },
      { id: "password", permissions: ["users.manage"] },
      { id: "pay", permissions: ["clinic.payroll"], warn: true },
    ],
  },
  {
    key: "clinicSetup",
    icon: "settings",
    permissions: ["clinic.manage"],
    module: "clinic",
    tour: [],
    opens: "/clinic/settings",
    sections: [
      { id: "services", tip: true },
      { id: "offers" },
      { id: "forms", warn: true },
      { id: "orders" },
      { id: "settings" },
      { id: "locations", tip: true, warn: true },
      { id: "separate", tip: true, warn: true },
      { id: "system", permissions: ["settings.manage"], warn: true },
      { id: "calendar", permissions: ["settings.manage"], warn: true },
    ],
  },
  {
    key: "clinicStock",
    icon: "items",
    permissions: ["items.view", "batches.receive", "stock.count", "stock.dispose", "stock.transfer", "alerts.view", "sales.create", "panel.create", "reports.sales", "reports.financial"],
    tour: [],
    opens: "/clinic/products",
    sections: [
      { id: "around", permissions: ["items.view"] },
      { id: "products", permissions: ["items.create", "items.edit"] },
      { id: "receive", permissions: ["batches.receive"], tip: true },
      { id: "counts", permissions: ["stock.count"], module: "counts" },
      { id: "dispose", permissions: ["stock.dispose"], module: "dispose", warn: true },
      { id: "transfers", permissions: ["stock.transfer"], several: true },
      { id: "alerts", permissions: ["alerts.view"] },
      { id: "sales", permissions: ["sales.create"], tip: true },
      { id: "panel", permissions: ["panel.create"], module: "panel" },
      { id: "reports", permissions: ["reports.sales", "reports.financial"], warn: true },
    ],
  },
  {
    key: "clinicReports",
    icon: "reports",
    permissions: ["clinic.reports"],
    tour: [],
    opens: "/clinic/reports",
    sections: [
      { id: "dashboard" },
      { id: "run", warn: true },
    ],
  },
  {
    key: "phoneApp",
    icon: "sell",
    permissions: ["sales.create", "sales.view_all", "users.manage"],
    tour: ["sales"],
    opens: "/clinic/app",
    sections: [
      { id: "setup", tip: true },
      { id: "signIn", warn: true },
      { id: "offline", permissions: ["sales.create"], warn: true },
      { id: "back", permissions: ["sales.create"] },
      { id: "review", permissions: ["sales.view_all"] },
      { id: "devices", permissions: ["users.manage"], tip: true },
      { id: "locations", permissions: ["users.manage"], several: true },
    ],
  },
  {
    key: "delivery",
    icon: "receive",
    permissions: ["batches.receive"],
    tour: ["receive", "items"],
    opens: "/clinic/products/receive",
    sections: [
      { id: "before", warn: true },
      { id: "scan", module: "barcodes", tip: true },
      { id: "form" },
      { id: "lot", tip: true },
      { id: "expiry", warn: true },
      { id: "quantity", tip: true },
      { id: "save" },
      { id: "wrong", warn: true },
    ],
  },
  {
    key: "medicines",
    icon: "items",
    permissions: ["items.create", "items.edit", "items.import", "items.archive"],
    tour: ["items", "categories"],
    opens: "/clinic/products",
    sections: [
      { id: "check", tip: true },
      { id: "basics", permissions: ["items.create"] },
      { id: "class", permissions: ["items.create", "items.edit"], warn: true },
      { id: "units", permissions: ["items.create", "items.edit"], tip: true },
      { id: "stockLevels", permissions: ["items.create", "items.edit"] },
      { id: "price", permissions: ["items.set_price"] },
      { id: "barcodes", permissions: ["items.create", "items.edit"], module: "barcodes" },
      { id: "then", permissions: ["items.create"], warn: true },
      { id: "import", permissions: ["items.import"], module: "import", tip: true },
      { id: "edit", permissions: ["items.edit", "items.archive"] },
    ],
  },
  {
    key: "suppliers",
    icon: "suppliers",
    permissions: ["suppliers.manage", "items.create"],
    tour: ["suppliers", "categories"],
    opens: "/clinic/products/suppliers",
    sections: [
      { id: "suppliers", permissions: ["suppliers.manage"], module: "suppliers" },
      { id: "categories", permissions: ["items.create"], module: "categories", tip: true },
    ],
  },
  {
    key: "alerts",
    icon: "alerts",
    permissions: ["alerts.view"],
    tour: ["dashboard", "alerts"],
    opens: "/clinic/products/alerts",
    sections: [
      { id: "kinds" },
      { id: "routine", tip: true },
      { id: "act", permissions: ["alerts.manage"] },
      // Only for whoever the owner has let decide what counts as urgent.
      { id: "rules", permissions: ["alerts.configure"], tip: true, warn: true },
      { id: "critical", warn: true },
    ],
  },
  {
    key: "disposal",
    icon: "dispose",
    permissions: ["stock.dispose"],
    module: "dispose",
    tour: ["dispose"],
    opens: "/clinic/products/dispose",
    sections: [
      { id: "when" },
      { id: "steps", warn: true },
      { id: "why", tip: true },
    ],
  },
  {
    key: "counts",
    icon: "counts",
    permissions: ["stock.count"],
    module: "counts",
    tour: ["counts"],
    opens: "/clinic/products/counts",
    sections: [
      { id: "when", tip: true },
      { id: "start" },
      { id: "count", warn: true },
      { id: "enter" },
      { id: "post", warn: true },
    ],
  },
  {
    key: "transfers",
    icon: "transfers",
    permissions: ["stock.transfer"],
    several: true,
    tour: ["transfers"],
    opens: "/clinic/products/transfers",
    sections: [
      { id: "send", tip: true, warn: true },
      { id: "receive", tip: true },
      { id: "cancel" },
    ],
  },
  {
    key: "reports",
    icon: "reports",
    permissions: ["reports.sales", "reports.financial"],
    tour: ["reports"],
    opens: "/clinic/reports",
    sections: [
      { id: "period" },
      { id: "locations", several: true },
      { id: "sales", permissions: ["reports.sales"] },
      { id: "movements", permissions: ["reports.sales"], tip: true },
      { id: "money", permissions: ["reports.financial"] },
      { id: "export", tip: true },
      { id: "history", permissions: ["sales.import_history"], warn: true },
    ],
  },
  {
    key: "accounts",
    icon: "users",
    permissions: ["users.manage"],
    tour: ["users"],
    opens: "/clinic/employees",
    sections: [
      { id: "create", tip: true },
      { id: "permissions", warn: true },
      { id: "password", warn: true },
      { id: "manage" },
      { id: "owner" },
    ],
  },
  {
    key: "settings",
    icon: "settings",
    permissions: ["settings.manage"],
    tour: ["settings"],
    opens: "/clinic/settings/pharmacy",
    sections: [
      { id: "business" },
      { id: "receipt" },
      { id: "modules", tip: true },
      { id: "tax", warn: true },
      { id: "panelRules", module: "panel", tip: true },
      { id: "thresholds" },
      { id: "returns" },
      { id: "demo", ownerOnly: true, warn: true },
    ],
  },
];

type Access = { grant: Grant; flags: ModuleFlags; /** Whether there is more than one clinic to work in. */ several?: boolean };

function allowed(
  entry: { permissions?: readonly Permission[]; module?: ModuleKey; ownerOnly?: boolean; several?: boolean },
  { grant, flags, several }: Access,
): boolean {
  if (entry.ownerOnly && !grant.isOwner) return false;
  if (entry.several && !several) return false;
  if (entry.module && !flags[entry.module]) return false;
  return !entry.permissions?.length || canAny(grant, entry.permissions);
}

/** The guides this account is offered, each cut down to the sections that apply to it. */
export function guidesFor(access: Access): Guide[] {
  return GUIDES.filter((guide) => allowed(guide, access))
    .map((guide) => ({
      ...guide,
      sections: guide.sections.filter((section) => allowed(section, access)),
    }))
    .filter((guide) => guide.sections.length > 0);
}
