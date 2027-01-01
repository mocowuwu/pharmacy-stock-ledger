import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { openOfflineReviewCount } from "@/lib/dal/offline";
import { listSales } from "@/lib/dal/sales";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { PRESETS, resolveRange } from "@/lib/reports/catalogue";
import { Alert } from "../../../../_ui/form";
import { Head } from "../../../../_ui/Head";
import { RangeFilter, Records, SearchBox } from "../../../../_ui/lists";
import { Tag } from "../../../../_ui/parts";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.sales") };
}

const MOST = 500;

/** Every pharmacy sale: rung up at its till, on its phone, or sold with a clinic ticket. */
export default async function SalesPage({ searchParams }: PageProps<"/clinic/products/sales">) {
  const session = await requirePermission("sales.create");
  // Read first: it sets the timezone the dates below are worked out in.
  await getSettings();
  const [t, locale, query] = [await getTranslations(), (await getLocale()) as "id" | "en", await searchParams];
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset"), from: text("from"), to: text("to") });
  const q = text("q")?.trim();
  // A number is looked for on every day: whoever has the receipt in hand should not need its date as well.
  const [rows, waiting] = await Promise.all([
    listSales({ limit: MOST, query: q, ...(!q && { from: range.from, to: range.to }) }),
    can(session.grant, "sales.view_all") ? openOfflineReviewCount() : 0,
  ]);
  const kept = rows.filter((s) => s.status !== "voided");
  return (
    <>
      <Head title={t("clinic.stock.item.sales")} hint={t("clinic.stock.salesHint", { count: kept.length, total: formatMoney(kept.reduce((sum, s) => sum + s.total, 0)) })}>
        <SearchBox placeholder={t("clinic.stock.findReceipt")} />
        {!q && <RangeFilter preset={range.preset} from={range.from} to={range.to} options={PRESETS.map((p) => ({ value: p, label: t(`reports.preset.${p}`) }))} />}
      </Head>
      {waiting > 0 && <div className="px-4 pt-4 sm:px-6"><Alert tone="warning"><Link href="/clinic/products/offline" className="font-medium hover:underline">{t("offlineReview.waiting", { count: waiting })}</Link></Alert></div>}
      <div className="sm:px-6">
        <Records find={false}
          columns={[{ label: t("sales.number") }, { label: t("sales.when") }, { label: t("sales.cashier") }, { label: t("sales.method") }, { label: t("sales.status") }, { label: t("sales.total"), end: true }]}
          rows={rows.map((s) => ({
            key: s.id, href: `/clinic/products/sales/${s.id}`, faint: s.status === "voided",
            cells: [
              <span key="n" className="tabular">{s.saleNumber}{s.offlineNumber && <span className="text-muted" title={t("sales.offlineHint")}> · {s.offlineNumber}</span>}</span>,
              <span key="w" className="tabular">{formatDateTime(s.soldAt, locale)}</span>, s.cashier, t(`paymentMethod.${s.paymentMethod}`),
              <Tag key="s" tone={s.status === "voided" ? "critical" : "accent"}>{t(`sales.${s.status}`)}</Tag>, <span key="t" className={`tabular ${s.status === "voided" ? "line-through" : ""}`}>{formatMoney(s.total)}</span>,
            ],
          }))}
          empty={t(q ? "clinic.checkout.noMatch" : "sales.empty")}
        />
        {rows.length === MOST && <p className="px-4 py-3 text-sm text-muted sm:px-0">{t("clinic.stock.mostShown", { count: MOST })}</p>}
      </div>
    </>
  );
}
