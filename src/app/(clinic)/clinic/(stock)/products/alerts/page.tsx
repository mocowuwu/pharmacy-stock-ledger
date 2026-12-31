import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { canSnooze, type AlertType } from "@/lib/alerts/rules";
import { can } from "@/lib/auth/permissions";
import { listAlerts } from "@/lib/dal/alerts";
import { requirePermission } from "@/lib/dal/session";
import { dayOf, daysBetween, formatDate, formatExpiry, today } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Head } from "../../../../_ui/Head";
import { FilterSelect } from "../../../../_ui/lists";
import { Alerts, Refresh } from "./Alerts";

const TYPES: AlertType[] = ["expired_stock", "out_of_stock", "expiring_urgent", "low_stock", "expiring_notice", "dead_stock"];

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.alerts") };
}

/** What the shelf needs from somebody, worst first. The rules behind it are the pharmacy's own. */
export default async function AlertsPage({ searchParams }: PageProps<"/clinic/products/alerts">) {
  const session = await requirePermission("alerts.view");
  const [t, locale, query] = [await getTranslations(), (await getLocale()) as "id" | "en", await searchParams];
  const type = TYPES.find((x) => x === query.type);
  const list = await listAlerts({ type });
  const may = (permission: Parameters<typeof can>[1]) => can(session.grant, permission);
  return (
    <>
      <Head title={t("clinic.stock.item.alerts")} hint={t("alerts.subtitle")} end={<Refresh />}>
        <FilterSelect name="type" label={t("alerts.allTypes")} options={[{ value: "", label: t("alerts.allTypes") }, ...TYPES.map((x) => ({ value: x, label: t(`alertType.${x}`) }))]} />
      </Head>
      <Alerts
        manage={may("alerts.manage")}
        rows={list.map((a) => {
          const c = (a.context ?? {}) as Record<string, number | string | null>;
          const n = (key: string) => (typeof c[key] === "number" ? (c[key] as number) : null);
          const [qty, onHand, cover, value, expired, reorder, point] = [n("qty"), n("onHand"), n("daysOfCover"), n("valueAtCost"), n("expiredUnits"), n("reorderQty"), n("reorderPoint")];
          const age = daysBetween(dayOf(a.firstSeenAt), today());
          const more = [
            a.expiryDate && `${a.lotNumber ?? t("stock.legacyLot")} · ${formatExpiry(a.expiryDate, locale)}`,
            qty != null && t("alerts.unitsAffected", { qty, unit: a.unit }),
            onHand != null && `${t("alerts.unitsAffected", { qty: onHand, unit: a.unit })}${point != null ? ` / ${point}` : ""}`,
            cover != null && t("alerts.daysOfCover", { days: cover }),
            value ? t("alerts.valueAtRisk", { value: formatMoney(value) }) : null,
            expired ? t("alerts.expiredUnitsOnShelf", { qty: expired }) : null,
            reorder ? t("alerts.reorderSuggestion", { qty: reorder }) : null,
            a.type === "dead_stock" && (c.lastSoldOn ? t("alerts.lastSold", { days: daysBetween(String(c.lastSoldOn), today()) }) : t("alerts.neverSold")),
          ].filter((x): x is string => Boolean(x));
          const short = a.type === "low_stock" || a.type === "out_of_stock";
          return {
            id: a.id, name: [a.itemName, a.strength].filter(Boolean).join(" "), type: t(`alertType.${a.type}`), tone: a.severity, more, since: age > 0 ? t("alerts.since", { days: age }) : t("alerts.sinceToday"),
            handled: a.acknowledgedAt && a.acknowledgedBy ? t("alerts.acknowledged", { name: a.acknowledgedBy }) : a.snoozedUntil ? t("alerts.snoozedUntil", { date: formatDate(a.snoozedUntil, locale) }) : "",
            done: a.status === "acknowledged", snooze: canSnooze(a.type),
            links: [
              a.type === "expired_stock" && may("stock.dispose") && { href: "/clinic/products/dispose", label: t("dispose.disposeThis") },
              short && may("clinic.manage") && { href: `/clinic/orders/new?items=${a.itemId}:${reorder || 1}`, label: t("clinic.product.order") },
              short && may("batches.receive") && { href: `/clinic/products/receive?item=${a.itemId}`, label: t("clinic.stock.item.receive") },
              may("items.view") && { href: `/clinic/products/${a.itemId}`, label: t("clinic.stock.openProduct") },
            ].filter((x): x is { href: string; label: string } => Boolean(x)),
          };
        })}
      />
    </>
  );
}
