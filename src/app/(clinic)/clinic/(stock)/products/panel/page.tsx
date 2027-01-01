import type { Metadata } from "next";
import { paperOf } from "@/lib/dal/branches";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintLetterhead } from "@/app/(app)/reports/RangePicker";
import { can } from "@/lib/auth/permissions";
import { panelOverview, panelPending } from "@/lib/dal/panel";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { panelAmounts } from "@/lib/panel/amounts";
import { PRESETS, resolveRange } from "@/lib/reports/catalogue";
import { Downloads } from "../../../../_ui/Downloads";
import { Figures } from "../../../../_ui/Figures";
import { Alert } from "../../../../_ui/form";
import { Head } from "../../../../_ui/Head";
import { Icon } from "../../../../_ui/icons";
import { RangeFilter } from "../../../../_ui/lists";
import { create } from "../../../../_ui/styles";
import { Entries } from "./Entries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("panel.title") };
}

/** What the pharmacy ordered for doctors. A record of orders and money: nothing here ever stood on the shelf. */
export default async function PanelPage({ searchParams }: PageProps<"/clinic/products/panel">) {
  const session = await requirePermission("panel.view");
  // Read first: it sets the timezone the dates below are worked out in.
  await getSettings();
  const paper = await paperOf();
  const [t, locale, query] = [await getTranslations(), (await getLocale()) as "id" | "en", await searchParams];
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset"), from: text("from"), to: text("to") });
  const may = (permission: Parameters<typeof can>[1]) => can(session.grant, permission);
  const waitingOnly = query.status === "pending";
  const [{ rows, totals, truncated, canSeeCost }, waiting] = await Promise.all([
    panelOverview(range, waitingOnly ? { status: "pending" } : undefined), may("panel.approve") ? panelPending() : 0,
  ]);
  const period = `${formatDate(range.from, locale)} – ${formatDate(range.to, locale)}`;
  return (
    <>
      <style>{"@media print { @page { size: A4 landscape; margin: 12mm; } }"}</style>
      <PrintLetterhead business={paper.business || t("app.name")} address={paper.address} title={t("panel.title")} period={waitingOnly ? t("panel.statusPending") : period} printedBy={t("reports.printedBy", { name: session.user.fullName, when: formatDateTime(new Date(), locale) })} />
      <Head title={t("panel.title")} hint={t("clinic.stock.panelHint")} end={!waitingOnly && <Downloads href={`/panel/export?from=${range.from}&to=${range.to}`} />}>
        {may("panel.create") && <Link href="/clinic/products/panel/new" className={create}><Icon name="plus" size={18} /> {t("panel.newEntry")}</Link>}
        {!waitingOnly && <RangeFilter preset={range.preset} from={range.from} to={range.to} options={PRESETS.map((p) => ({ value: p, label: t(`reports.preset.${p}`) }))} />}
      </Head>
      {(waitingOnly || waiting > 0) && (
        <div className="px-4 pt-4 sm:px-6 print:hidden">
          <Alert tone={waitingOnly ? "notice" : "warning"}>
            {waitingOnly ? t("panel.pendingOnly") : t("panel.pendingNotice", { count: waiting })}{" "}
            <Link href={waitingOnly ? "/clinic/products/panel" : "/clinic/products/panel?status=pending"} className="font-medium text-accent hover:underline">{t(waitingOnly ? "panel.pendingBack" : "panel.pendingShow")}</Link>
          </Alert>
        </div>
      )}
      {!waitingOnly && (
        <Figures
          items={[
            { label: t("panel.totalRevenue"), value: formatMoney(totals.revenue) }, { label: t("panel.totalEntries"), value: totals.entries.toLocaleString(locale) }, { label: t("panel.totalQty"), value: totals.qty.toLocaleString(locale) },
            ...(totals.tax > 0 ? [{ label: t("panel.totalTax"), value: formatMoney(totals.tax) }] : []), ...(totals.cost !== null ? [{ label: t("panel.totalCost"), value: formatMoney(totals.cost) }] : []),
            ...(totals.margin !== null ? [{ label: t("panel.totalMargin"), value: formatMoney(totals.margin), bad: totals.margin < 0 }] : []),
          ]}
        />
      )}
      <Entries
        cost={canSeeCost} empty={t(waitingOnly ? "panel.pendingEmpty" : "panel.empty")}
        rows={rows.map((r) => {
          const [amounts, voided] = [panelAmounts(r), r.voidedAt !== null];
          const state = voided ? "voided" : r.status;
          return {
            id: r.id, number: r.entryNumber, date: formatDate(r.entryDate, locale), order: r.orderRef ?? "", code: r.itemCode, name: r.itemName, qty: `${r.qty} ${r.unit}`, price: formatMoney(r.unitPrice), total: formatMoney(amounts.line),
            tax: r.taxMode === null ? null : t(r.taxMode === "exclusive" ? "panel.taxLineTop" : "panel.taxLineInside", { tax: formatMoney(r.taxAmount) }),
            forWhom: r.destination ?? "", partner: r.partnerName ?? "", notes: r.notes ?? "", by: [r.recordedBy, r.pharmacist && t("panel.pharmacistName", { name: r.pharmacist })].filter(Boolean).join(" · "),
            cost: r.unitCost === null ? null : formatMoney(r.qty * r.unitCost), margin: r.unitCost === null ? null : formatMoney(amounts.net - r.qty * r.unitCost), state,
            stateNote: voided ? `${t("panel.voidedBy", { name: r.voidedBy ?? "" })}: ${r.voidReason ?? ""}` : r.status === "pending" ? t("panel.notCounted") : r.status === "rejected" ? `${t("panel.rejectedBy", { name: r.decidedBy ?? "" })}: ${r.decisionNote ?? ""}` : r.decidedBy && r.decidedBy !== r.recordedBy ? t("panel.approvedBy", { name: r.decidedBy }) : "",
            // Nobody decides their own. The owner has nobody above them, so theirs are never held.
            mayDecide: may("panel.approve") && r.status === "pending" && !voided && (session.user.isOwner || r.recordedById !== session.user.id),
            mayVoid: may("panel.void") && !voided && r.status !== "rejected",
          };
        })}
      />
      {truncated && <p className="px-4 py-3 text-sm text-muted sm:px-6">{t("panel.showingFirst", { count: rows.length })}</p>}
    </>
  );
}
