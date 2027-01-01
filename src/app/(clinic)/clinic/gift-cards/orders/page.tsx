import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { readGiftOrders } from "@/lib/dal/clinic/site";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { can } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Panel, TitleBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { giftCardTabs } from "../tabs";
import { DecideOrder } from "./DecideOrder";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.gift.orders") };
}

/** Gift cards ordered on the public page. Each is a promise until somebody here has seen the money. */
export default async function GiftOrdersPage() {
  const session = await requirePermission("clinic.checkout");
  await getSettings();
  const locale = (await getLocale()) as "id" | "en";
  const [t, orders, options] = await Promise.all([getTranslations(), readGiftOrders(), readClinicOptions()]);
  const waiting = orders.filter((o) => o.status === "waiting").length;
  return (
    <>
      <TitleBar title={t("clinic.nav.giftCards")} tabs={giftCardTabs(t, waiting, can(session.grant, "clinic.manage"))} />
      <div className={column}>
        <p className="text-sm text-muted">{t("clinic.gift.ordersIntro")}</p>
        {orders.length === 0 && <p className="py-8 text-center text-sm text-muted italic">{t("clinic.gift.noOrders")}</p>}
        <ul className="flex flex-col gap-3 empty:hidden">
          {orders.map((o) => (
            <li key={o.id}>
              <Panel className={`p-4 ${o.status === "waiting" ? "" : "text-muted"}`}>
                <div className="flex flex-wrap items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="tabular text-base font-semibold">{formatMoney(o.amount)} <span className="text-sm font-normal text-muted">{o.number}</span></p>
                    <p>{t("clinic.gift.fromWhom", { name: o.senderName })} <span className="tabular text-muted">{[o.senderPhone, o.senderEmail].filter(Boolean).join(" · ")}</span></p>
                    {o.recipientName && <p>{t("clinic.gift.forWhom", { name: o.recipientName })} <span className="tabular text-muted">{[o.recipientPhone, o.recipientEmail].filter(Boolean).join(" · ")}</span></p>}
                    {o.message && <p className="mt-1.5 rounded-md bg-surface-2 px-3 py-2 whitespace-pre-wrap">{o.message}</p>}
                    <p className="mt-1.5 text-xs text-faint">{formatDateTime(o.createdAt, locale)}</p>
                    {o.code && <p className="mt-1 font-mono tracking-wide">{o.code}</p>}
                  </div>
                  {o.status === "waiting" ? <DecideOrder id={o.id} amount={o.amount} types={options.payments.types} /> : (
                    <span>{t(`clinic.gift.status.${o.status}`)}{o.ticketId && <Link href={`/clinic/tickets/${o.ticketId}`} className="ml-2 text-accent hover:underline">{t("clinic.receipt.title")}</Link>}</span>
                  )}
                </div>
              </Panel>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
