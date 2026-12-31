import { getTranslations } from "next-intl/server";
import { and, eq } from "drizzle-orm";
import { ClinicGuard } from "@/components/ClinicSwitch";
import { getDb } from "@/db";
import { tickets } from "@/db/schema";
import { canAny } from "@/lib/auth/permissions";
import { readOptions } from "@/lib/clinic/options";
import { loadSettings } from "@/lib/clinic/book";
import { countToSend } from "@/lib/dal/clinic/messages";
import { alertBadge } from "@/lib/dal/alerts";
import { clinicChoices } from "@/lib/dal/branches";
import { clinicLook } from "@/lib/dal/clinic/site";
import { myClock } from "@/lib/dal/clinic/staff";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { clinicFont } from "../fonts/clinic";
import { signOut } from "../actions";
import { NAV, splitNav, type NavEntry } from "./_ui/nav";
import { RequestAlert } from "./_ui/RequestAlert";
import { ReorderReminder } from "./_ui/ReorderReminder";
import { TopBar, type ClinicNavItem, type Notice } from "./_ui/TopBar";

/**
 * The clinic's own frame: a row of icons across the top instead of the
 * pharmacy's sidebar. Like that menu it lists only what the account may open,
 * and like that menu it is a courtesy -- each screen asks for itself.
 */
export default async function ClinicLayout({ children }: LayoutProps<"/">) {
  const session = await requirePermission("clinic.view");
  const t = await getTranslations();
  const settings = await getSettings();
  const allowed = (entry: NavEntry) => canAny(session.grant, entry.permissions);
  const db = await getDb();
  const [waiting, own, unsent, look, clock, stock, places] = await Promise.all([
    canAny(session.grant, ["clinic.requests"]) ? db.$count(tickets, and(eq(tickets.status, "requested"), eq(tickets.branchId, session.branch.id))) : 0,
    loadSettings(db),
    canAny(session.grant, ["clinic.book"]) ? countToSend() : null,
    clinicLook(),
    myClock(),
    canAny(session.grant, ["alerts.view"]) ? alertBadge() : null,
    clinicChoices(),
  ]);
  const notices: Notice[] = [
    ...(waiting > 0 ? [{ key: "requests", href: "/clinic/requests", text: t("clinic.request.alert", { n: waiting }) }] : []),
    ...(unsent ? [{ key: "messages", href: "/clinic/messages", text: t("clinic.nav.toSend", { n: unsent }) }] : []),
    ...(stock && stock.total > 0 ? [{ key: "stock", href: "/clinic/products/alerts", text: t("clinic.stock.bell", stock) }] : []),
  ];
  const { main, more } = splitNav(NAV.filter(allowed), readOptions(own.options).navigation.bar);
  const item = (entry: NavEntry): ClinicNavItem => ({
    key: entry.key, href: entry.href, icon: entry.icon, label: t(`clinic.nav.${entry.key}`), also: entry.also,
    badge: entry.key === "requests" ? waiting : undefined,
  });
  return (
    <div className={`clinic flex min-h-dvh flex-col ${clinicFont.variable}`}>
      <TopBar
        main={main.map(item)}
        more={more.map(item)}
        brand={settings.businessName || t("app.name")}
        logo={look.logo}
        places={places}
        notices={notices}
        messages={unsent}
        onClock={clock && clock.since != null}
        userName={session.user.fullName}
        signOut={signOut}
      />
      <main className="flex min-w-0 flex-1 flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0 print:pb-0">{children}</main>
      {places.clinics.length > 0 && <ClinicGuard {...places} />}
      {canAny(session.grant, ["clinic.requests"]) && <RequestAlert clinic={session.branch.id} />}
      {canAny(session.grant, ["clinic.manage"]) && <ReorderReminder />}
    </div>
  );
}
