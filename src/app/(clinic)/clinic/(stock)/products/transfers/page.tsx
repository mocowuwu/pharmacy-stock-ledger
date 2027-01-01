import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requirePermission } from "@/lib/dal/session";
import { hasOtherShelves, listTransfers } from "@/lib/dal/transfers";
import { formatDateTime } from "@/lib/format/date";
import { Head } from "../../../../_ui/Head";
import { Icon } from "../../../../_ui/icons";
import { Records } from "../../../../_ui/lists";
import { Tag } from "../../../../_ui/parts";
import { create } from "../../../../_ui/styles";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.transfers") };
}

/** Stock that came to this location or left it. What is still on its way stands first. */
export default async function TransfersPage() {
  await requirePermission("stock.transfer");
  const [t, locale] = [await getTranslations(), (await getLocale()) as "id" | "en"];
  const [rows, others] = await Promise.all([listTransfers(200), hasOtherShelves()]);
  return (
    <>
      <Head title={t("clinic.stock.item.transfers")} hint={t("transfers.hint")}>
        {others && <Link href="/clinic/products/transfers/new" className={create}><Icon name="plus" size={18} /> {t("transfers.new")}</Link>}
      </Head>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("dispose.number") }, { label: t("transfers.from") }, { label: t("transfers.to") }, { label: t("transfers.sent") }, { label: t("transfers.products"), end: true }, { label: t("common.status") }]}
          rows={rows.map((r) => ({
            key: r.id, href: `/clinic/products/transfers/${r.id}`, faint: r.cancelledAt != null,
            cells: [
              <span key="n" className="tabular">{r.number}</span>, r.from, r.to, <span key="s">{formatDateTime(r.sentAt, locale)} · {r.sentBy}</span>, <span key="p" className="tabular">{r.products}</span>,
              <Tag key="t" tone={r.cancelledAt || r.receivedAt ? "neutral" : r.incoming ? "warning" : "accent"}>{t(`transfers.state.${r.cancelledAt ? "cancelled" : r.receivedAt ? "received" : r.incoming ? "toReceive" : "sent"}`)}</Tag>,
            ],
          }))}
          empty={t(others ? "transfers.none" : "transfers.nowhere")}
        />
      </div>
    </>
  );
}
