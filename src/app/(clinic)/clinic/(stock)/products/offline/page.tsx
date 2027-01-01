import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { listOfflineReviews } from "@/lib/dal/offline";
import { requirePermission } from "@/lib/dal/session";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Head } from "../../../../_ui/Head";
import { FilterSelect } from "../../../../_ui/lists";
import { Reviews } from "./Reviews";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.offline") };
}

/** Sales a phone made without the server, that could not simply be booked. Each waits until somebody decides. */
export default async function OfflinePage({ searchParams }: PageProps<"/clinic/products/offline">) {
  await requirePermission("sales.view_all");
  const [t, locale, query] = [await getTranslations(), (await getLocale()) as "id" | "en", await searchParams];
  const closed = query.show === "closed";
  const rows = await listOfflineReviews({ open: !closed });
  const why = (reason: string) => (t.has(`offlineReview.reason.${reason}`) ? t(`offlineReview.reason.${reason}`) : t.has(`errors.${reason}`) ? t(`errors.${reason}`) : reason);
  return (
    <>
      <Head title={t("clinic.stock.item.offline")} hint={t("offlineReview.subtitle")}>
        <FilterSelect name="show" label={t("sales.status")} options={[{ value: "", label: t("clinic.stock.waitingOnes") }, { value: "closed", label: t("clinic.stock.closedOnes") }]} />
      </Head>
      <Reviews
        empty={t(closed ? "offlineReview.emptyClosed" : "offlineReview.empty")}
        rows={rows.map((r) => ({
          id: r.id, number: r.offlineNumber, posted: r.kind !== "not_posted", kind: t(`offlineReview.kind.${r.kind}`), who: t("offlineReview.soldBy", { cashier: r.cashier, device: r.device, when: formatDateTime(r.soldAt, locale) }),
          reasons: r.reasons.map(why), total: formatMoney(r.total), lines: t("offlineReview.lines", { count: r.lineCount }), sale: r.saleId && r.saleNumber ? { id: r.saleId, number: r.saleNumber } : null,
          resolved: r.resolvedAt ? `${t("offlineReview.resolvedBy", { name: r.resolvedBy ?? "", when: formatDateTime(r.resolvedAt, locale) })}: ${r.resolutionNote ?? ""}` : null,
        }))}
      />
    </>
  );
}
