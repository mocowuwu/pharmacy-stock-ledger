import { canAny, type Grant, type Permission } from "@/lib/auth/permissions";
import type { ModuleFlags, ModuleKey } from "@/lib/catalogue/modules";

/**
 * The subjects of Settings, each a page of its own. What belongs to
 * appointments leaves the menu while they are switched off; its page still
 * answers. `label` is for one whose words are the menu's own.
 */
export type SettingsEntry = { href: string; label: string; permissions: readonly Permission[]; module?: ModuleKey; ownerOnly?: boolean };

const at = "/clinic/settings";
const page = (key: string, permissions: readonly Permission[], rest: Partial<SettingsEntry> = {}): SettingsEntry => ({ href: `${at}/${key}`, label: `clinic.settings.item.${key.replace("-", "")}`, permissions, ...rest });
const MANAGE = ["clinic.manage"] as const;
const OWN = ["settings.manage"] as const;
const clinic = { module: "clinic" } as const;

export const SETTINGS_MENU: Array<{ key: string; items: SettingsEntry[] }> = [
  {
    key: "management", items: [
      { href: at, label: "clinic.settings.item.book", permissions: MANAGE, ...clinic },
      page("look", MANAGE, clinic), page("lists", MANAGE, clinic), page("taxes", MANAGE, clinic), page("discounts", MANAGE, clinic), page("receipts", MANAGE, clinic), page("loyalty", MANAGE, clinic),
      page("locations", MANAGE), page("menu", MANAGE), page("time-clock", MANAGE),
    ],
  },
  { key: "messaging", items: [page("company", MANAGE), page("messages", MANAGE, clinic), page("reviews", MANAGE, clinic), { href: "/clinic/messages", label: "clinic.settings.item.log", permissions: ["clinic.book"], ...clinic }] },
  { key: "payments", items: [page("payments", MANAGE, clinic), page("tickets", MANAGE, clinic)] },
  {
    key: "addOns", items: [
      { href: "/clinic/online", label: "clinic.nav.onlineBooking", permissions: MANAGE, ...clinic },
      page("website", MANAGE, clinic), page("gift-cards", MANAGE, clinic), page("kiosk", MANAGE, clinic), page("import", MANAGE, clinic),
    ],
  },
  {
    key: "system", items: [
      page("pharmacy", OWN), page("ppn", OWN), page("mail", OWN), page("calendar", OWN, clinic), page("phones", ["users.manage"]),
      { href: "/clinic/attendance/places", label: "clinic.settings.item.attendance", permissions: ["attendance.manage"] },
      { href: "/clinic/dashboard/arrange", label: "clinic.settings.item.dashboards", permissions: [], ownerOnly: true },
      page("sample", OWN, { ownerOnly: true }),
    ],
  },
];

/** Any one of these is a reason to have Settings in the menu at all. */
export const SETTINGS_PERMISSIONS: Permission[] = ["clinic.manage", "settings.manage", "users.manage"];

export function settingsMenu(grant: Grant, flags: ModuleFlags) {
  return SETTINGS_MENU
    .map((g) => ({ ...g, items: g.items.filter((i) => (i.ownerOnly ? grant.isOwner : canAny(grant, i.permissions)) && (!i.module || flags[i.module])) }))
    .filter((g) => g.items.length > 0);
}

/** Where Settings opens: the first subject this person has that is a page of Settings itself. */
export function settingsHome(grant: Grant, flags: ModuleFlags): string | null {
  return settingsMenu(grant, flags).flatMap((g) => g.items).find((i) => i.href.startsWith(at))?.href ?? null;
}
