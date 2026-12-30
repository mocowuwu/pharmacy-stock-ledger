import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { itemsToOrder, orderList } from "@/lib/dal/clinic/orders";
import { requirePermission } from "@/lib/dal/session";
import { formatDate, today } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Icon } from "../../_ui/icons";
import { Records } from "../../_ui/lists";
import { ReminderChoice } from "../../_ui/ReorderReminder";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { productTabs } from "../products/tabs";
import { ToOrder } from "./ToOrder";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.orders") };
}

export default async function OrdersPage({ searchParams }: PageProps<"/clinic/orders">) {
  const session = await requirePermission("clinic.manage");
  const [t, locale, { show }] = [await getTranslations(), (await getLocale()) as "id" | "en", await searchParams];
  const view = show === "open" || show === "complete" ? show : null;
  return (
    <>
      <TitleBar title={t("clinic.nav.products")} tabs={productTabs(t, session.grant, view ?? "items")} actions={!view && <ReminderChoice />}>
        <Link href="/clinic/orders/new" className={create}><Icon name="plus" size={18} /> {t("clinic.order.new")}</Link>
        {!view && <p className="text-sm text-muted">{t("clinic.order.intro")}</p>}
      </TitleBar>
      <div className="sm:px-6">{view ? <Orders rows={await orderList(view)} locale={locale} t={t} /> : <ToOrder rows={await itemsToOrder()} today={today()} />}</div>
    </>
  );
}

function Orders({ rows, locale, t }: { rows: Awaited<ReturnType<typeof orderList>>; locale: "id" | "en"; t: Awaited<ReturnType<typeof getTranslations>> }) {
  return (
    <Records
      columns={[
        { label: t("clinic.order.supplier") }, { label: t("clinic.order.number") }, { label: t("common.date") }, { label: t("clinic.order.dueOn") }, { label: t("common.status") }, { label: t("clinic.order.payment") }, { label: t("common.total"), end: true },
      ]}
      rows={rows.map((o) => ({
        key: o.id, href: `/clinic/orders/${o.id}`, faint: o.cancelledAt != null,
        cells: [
          o.supplier, <span key="n" className="tabular">{o.number}</span>, <span key="d" className="tabular">{formatDate(o.createdAt, locale)}</span>, o.dueOn && <span key="e" className="tabular">{formatDate(o.dueOn, locale)}</span>,
          o.cancelledAt ? t("clinic.order.cancelled") : <span key="a" className="tabular">{t("clinic.order.arrived", { got: o.received, of: o.ordered })}</span>, o.cancelledAt ? "" : t(o.paid ? "clinic.order.paid" : "clinic.order.unpaid"),
          <span key="t" className="tabular">{formatMoney(o.total)}</span>,
        ],
      }))}
      empty={t("clinic.order.none")}
    />
  );
}
