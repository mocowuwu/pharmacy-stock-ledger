import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { closedTickets } from "@/lib/dal/clinic/checkout";
import { requirePermission } from "@/lib/dal/session";
import { formatDateTime } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { FilterSelect, Records, SearchBox } from "../../_ui/lists";
import { RecordBar, StatusTag, Strip } from "../../_ui/parts";
import { plain } from "../../_ui/styles";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.checkout.allClosed") };
}

/** Closed tickets by number, name or phone: where a refund or a correction starts. */
export default async function TicketsPage({ searchParams }: PageProps<"/clinic/tickets">) {
  await requirePermission("clinic.checkout");
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const { q, client, show } = await searchParams;
  const query = typeof q === "string" ? q.slice(0, 80) : "";
  const clientId = typeof client === "string" && isUuid(client) ? client : undefined;
  const status = show === "voided" || show === "closed" ? show : undefined;
  const rows = await closedTickets({ query, clientId, status, limit: 200 });
  return (
    <>
      <RecordBar title={t("clinic.checkout.allClosed")} close="/clinic/checkout" />
      <Strip end={<span className="text-sm text-muted italic">{t("clinic.refund.intro")}</span>}>
        <SearchBox placeholder={t("clinic.checkout.findClosed")} className="w-full sm:w-72" />
        <FilterSelect name="show" label={t("common.status")} options={[{ value: "", label: t("clinic.checkout.everyStatus") }, { value: "closed", label: t("clinic.status.closed") }, { value: "voided", label: t("clinic.status.voided") }]} />
        {clientId && <Link href="/clinic/tickets" className={plain}>{t("clinic.checkout.everyone")}</Link>}
      </Strip>
      <div className="sm:px-6">
        <Records find={false}
          columns={[{ label: t("clinic.giftCard.ticket") }, { label: t("clinic.giftCard.clientName") }, { label: t("clinic.checkout.items") }, { label: t("clinic.checkout.closedOn") }, { label: t("common.status") }, { label: t("common.total"), end: true }]}
          rows={rows.map((r) => ({
            key: r.id, href: `/clinic/tickets/${r.id}`, faint: r.status === "voided",
            cells: [
              <span key="n" className="tabular">{r.number}</span>, r.clientName ?? t("clinic.book.walkIn"), r.lines ?? "", <span key="d" className="tabular">{formatDateTime(r.closedAt!, locale)}</span>,
              <StatusTag key="s" status={r.status} />, <span key="t" className="tabular">{formatMoney(r.total ?? 0)}</span>,
            ],
          }))}
          empty={t(query ? "clinic.checkout.noMatch" : "clinic.checkout.noneClosed")}
        />
      </div>
    </>
  );
}
