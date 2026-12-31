import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { getCount } from "@/lib/dal/counts";
import { requirePermission } from "@/lib/dal/session";
import { formatDateTime, formatExpiry } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { RecordBar, Tag } from "../../../../_ui/parts";
import { Sheet } from "./Sheet";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("counts.sheet") };
}

/** One count sheet. On paper the system's own figure is left off, so nobody counts towards it. */
export default async function CountPage({ params }: PageProps<"/clinic/products/counts/[id]">) {
  const session = await requirePermission("stock.count");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [t, locale, count] = [await getTranslations(), (await getLocale()) as "id" | "en", await getCount(id)];
  if (!count) notFound();
  const open = count.status === "counting" || count.status === "review";
  const lines = count.lines.map((l) => ({
    id: l.id, itemId: l.itemId, name: [l.genericName, l.strength].filter(Boolean).join(" "), code: l.code, unit: l.unit, expected: l.expectedQty, counted: l.countedQty, reason: l.reason ?? "",
    lot: l.lotNumber ?? t("stock.legacyLot"), expiry: formatExpiry(l.expiryDate, locale), state: l.batchStatus === "active" ? "" : t(`batchStatus.${l.batchStatus}`),
  }));
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <RecordBar over={`${t("counts.sheet")} ${count.countNumber}`} title={count.name} close="/clinic/products/counts">
        <Tag tone={open ? "accent" : "neutral"}>{t(`counts.status.${count.status}`)}</Tag>
      </RecordBar>
      <Sheet
        id={id} open={open} canPost={can(session.grant, "stock.adjust")} canOpenItem={can(session.grant, "items.view")} lines={lines}
        paper={{ title: `${t("counts.sheet")} ${count.countNumber} · ${count.name}`, under: `${count.categoryName ?? t("counts.wholePharmacy")} · ${formatDateTime(count.startedAt, locale)}` }}
        facts={[`${t("counts.startedBy")}: ${count.startedBy}, ${formatDateTime(count.startedAt, locale)}`, count.postedAt && `${t("counts.postedAt")}: ${formatDateTime(count.postedAt, locale)}`].filter(Boolean).join(" · ")}
      />
    </>
  );
}
