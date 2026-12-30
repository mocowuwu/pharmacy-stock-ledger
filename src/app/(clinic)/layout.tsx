import { getTranslations } from "next-intl/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { tickets } from "@/db/schema";
import { canAny, type Permission } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { signOut } from "../actions";
import type { IconName } from "./_ui/icons";
import { TopBar, type ClinicNavItem } from "./_ui/TopBar";

/**
 * The clinic's own frame: a row of icons across the top instead of the
 * pharmacy's sidebar. Like that menu it lists only what the account may open,
 * and like that menu it is a courtesy -- each screen asks for itself.
 */
type Entry = { key: string; href: string; icon: IconName; permissions: Permission[] };

const MAIN: Entry[] = [
  { key: "dashboard", href: "/clinic/dashboard", icon: "dashboard", permissions: ["clinic.reports"] },
  { key: "book", href: "/clinic", icon: "book", permissions: ["clinic.view"] },
  { key: "checkout", href: "/clinic/checkout", icon: "checkout", permissions: ["clinic.checkout"] },
  { key: "clients", href: "/clinic/clients", icon: "clients", permissions: ["clinic.clients"] },
  { key: "requests", href: "/clinic/requests", icon: "requests", permissions: ["clinic.requests"] },
  { key: "services", href: "/clinic/services", icon: "services", permissions: ["clinic.manage"] },
  { key: "employees", href: "/clinic/employees", icon: "employees", permissions: ["clinic.manage"] },
];
const MORE: Entry[] = [
  { key: "reports", href: "/clinic/reports", icon: "reports", permissions: ["clinic.reports"] },
  { key: "packages", href: "/clinic/packages", icon: "packages", permissions: ["clinic.manage"] },
  { key: "giftCards", href: "/clinic/gift-cards", icon: "giftCards", permissions: ["clinic.checkout"] },
  { key: "resources", href: "/clinic/rooms", icon: "resources", permissions: ["clinic.manage"] },
  { key: "forms", href: "/clinic/forms", icon: "forms", permissions: ["clinic.view"] },
  { key: "settings", href: "/clinic/settings", icon: "settings", permissions: ["clinic.manage"] },
];

export default async function ClinicLayout({ children }: LayoutProps<"/">) {
  const session = await requirePermission("clinic.view");
  const t = await getTranslations();
  const settings = await getSettings();
  const allowed = (entry: Entry) => canAny(session.grant, entry.permissions);
  const waiting = canAny(session.grant, ["clinic.requests"])
    ? await (await getDb()).$count(tickets, eq(tickets.status, "requested"))
    : 0;
  const item = (entry: Entry): ClinicNavItem => ({
    key: entry.key, href: entry.href, icon: entry.icon, label: t(`clinic.nav.${entry.key}`),
    badge: entry.key === "requests" ? waiting : undefined,
  });
  return (
    <div className="clinic flex min-h-dvh flex-col">
      <TopBar
        main={MAIN.filter(allowed).map(item)}
        more={MORE.filter(allowed).map(item)}
        brand={settings.businessName || t("app.name")}
        userName={session.user.fullName}
        signOut={signOut}
      />
      <main className="flex min-w-0 flex-1 flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0 print:pb-0">{children}</main>
    </div>
  );
}
