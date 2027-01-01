import { getTranslations } from "next-intl/server";
import { and, eq } from "drizzle-orm";
import { ClinicGuard } from "@/components/ClinicSwitch";
import { getDb } from "@/db";
import { tickets } from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import { isDemo } from "@/lib/demo";
import { reviewCount } from "@/lib/dal/attendance";
import { countToSend } from "@/lib/dal/clinic/messages";
import { alertBadge } from "@/lib/dal/alerts";
import { clinicChoices } from "@/lib/dal/branches";
import { clinicLook } from "@/lib/dal/clinic/site";
import { openOfflineReviewCount } from "@/lib/dal/offline";
import { panelPending } from "@/lib/dal/panel";
import { requireSession } from "@/lib/dal/session";
import { clinicFont } from "../fonts/clinic";
import { signOut } from "../actions";
import { myMenu } from "./_ui/my-menu";
import type { NavEntry } from "./_ui/nav";
import { RequestAlert } from "./_ui/RequestAlert";
import { ReorderReminder } from "./_ui/ReorderReminder";
import { TopBar, type ClinicNavItem, type Notice } from "./_ui/TopBar";

/**
 * The frame of the whole program: a row of icons across the top. It lists only
 * what the account may open, which is a courtesy -- each screen asks for
 * itself. An attendance account has a frame too, for the one page it may read.
 */
export default async function ClinicLayout({ children }: LayoutProps<"/">) {
  const session = await requireSession({ allowAttendee: true });
  const t = await getTranslations();
  const { main, more, flags, clock, home } = await myMenu(session);
  const staff = session.user.kind !== "attendee";
  const may = (permission: Parameters<typeof can>[1]) => staff && can(session.grant, permission);
  const db = await getDb();
  const [waiting, unsent, look, stock, places, attendance, offline, orders] = await Promise.all([
    flags.clinic && may("clinic.requests") ? db.$count(tickets, and(eq(tickets.status, "requested"), eq(tickets.branchId, session.branch.id))) : 0,
    flags.clinic && may("clinic.book") ? countToSend() : null,
    clinicLook(session.branch.id),
    may("alerts.view") ? alertBadge() : null,
    staff ? clinicChoices() : { open: session.branch.id, clinics: [] },
    may("attendance.approve") ? reviewCount() : 0,
    may("sales.view_all") ? openOfflineReviewCount() : 0,
    flags.panel && may("panel.approve") ? panelPending() : 0,
  ]);
  const notices: Notice[] = [
    ...(waiting > 0 ? [{ key: "requests", href: "/clinic/requests", text: t("clinic.request.alert", { n: waiting }) }] : []),
    ...(unsent ? [{ key: "messages", href: "/clinic/messages", text: t("clinic.nav.toSend", { n: unsent }) }] : []),
    ...(attendance > 0 ? [{ key: "attendance", href: "/clinic/attendance/review", text: t("clinic.nav.toReview", { n: attendance }) }] : []),
    ...(orders > 0 ? [{ key: "panel", href: "/clinic/products/panel?status=pending", text: t("dashboard.panelPending", { count: orders }) }] : []),
    ...(offline > 0 ? [{ key: "offline", href: "/clinic/products/offline", text: t("clinic.nav.offline", { n: offline }) }] : []),
    ...(stock && stock.total > 0 ? [{ key: "stock", href: "/clinic/products/alerts", text: t("clinic.stock.bell", stock) }] : []),
  ];
  const badges: Record<string, number> = { requests: waiting, attendance };
  const item = (entry: NavEntry): ClinicNavItem => ({
    key: entry.key, href: entry.href, icon: entry.icon, label: t(`clinic.nav.${entry.key}`), also: entry.also, badge: badges[entry.key],
  });
  return (
    <div className={`clinic flex min-h-dvh flex-col ${clinicFont.variable}`}>
      <TopBar
        who={`${session.user.id}.${session.branch.id}`}
        main={main.map(item)}
        more={more.map(item)}
        home={home}
        demo={isDemo()}
        brand={look.brand}
        logo={look.logo}
        places={places}
        notices={notices}
        messages={unsent}
        onClock={clock?.button ? clock.since != null : null}
        staff={staff}
        userName={session.user.fullName}
        signOut={signOut}
      />
      <main className="flex min-w-0 flex-1 flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0 print:pb-0">{children}</main>
      {places.clinics.length > 0 && <ClinicGuard {...places} />}
      {flags.clinic && may("clinic.requests") && <RequestAlert clinic={session.branch.id} />}
      {may("clinic.manage") && <ReorderReminder />}
    </div>
  );
}
