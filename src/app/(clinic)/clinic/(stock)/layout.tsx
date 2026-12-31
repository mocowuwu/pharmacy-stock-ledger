import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { moduleFlags } from "@/lib/catalogue/modules";
import { alertBadge } from "@/lib/dal/alerts";
import { openOfflineReviewCount } from "@/lib/dal/offline";
import { panelPending } from "@/lib/dal/panel";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { hasOtherShelves, incomingTransfers } from "@/lib/dal/transfers";
import { TitleBar } from "../../_ui/parts";
import { SideMenu } from "../../_ui/SideMenu";
import { stockMenu } from "../../_ui/stock-menu";

/**
 * Products: everything about what stands on the shelf, with a menu of its own
 * down the left, the way Settings has one. A single product, an order or a
 * count sheet is a record and opens over the whole page, outside this frame.
 */
export default async function StockLayout({ children }: { children: ReactNode }) {
  const session = await requirePermission("clinic.view");
  const [t, settings] = [await getTranslations(), await getSettings()];
  const flags = moduleFlags(settings);
  const moves = can(session.grant, "stock.transfer");
  const [alerts, offline, pending, several, incoming] = await Promise.all([
    can(session.grant, "alerts.view") ? alertBadge() : null,
    can(session.grant, "sales.view_all") ? openOfflineReviewCount() : 0,
    flags.panel && can(session.grant, "panel.approve") ? panelPending() : 0,
    moves ? hasOtherShelves() : false,
    moves ? incomingTransfers() : 0,
  ]);
  const waiting: Record<string, { badge: number; alarm?: boolean }> = {
    ...(alerts && { alerts: { badge: alerts.total, alarm: alerts.critical > 0 } }), offline: { badge: offline, alarm: true }, panel: { badge: pending }, transfers: { badge: incoming },
  };
  const groups = stockMenu(session.grant, flags, several || incoming > 0).map((g) => ({
    key: g.key, label: t(`clinic.stock.group.${g.key}`),
    items: g.items.map((i) => ({ href: i.href, label: t(`clinic.stock.item.${i.key}`), ...waiting[i.key] })),
  }));
  return (
    <>
      <TitleBar title={t("clinic.nav.products")} />
      <div className="flex flex-1 flex-col md:flex-row">
        <SideMenu label={t("clinic.nav.products")} groups={groups} />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </>
  );
}
