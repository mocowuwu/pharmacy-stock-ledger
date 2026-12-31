import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { countableCategories, listCounts } from "@/lib/dal/counts";
import { requirePermission } from "@/lib/dal/session";
import { formatDate } from "@/lib/format/date";
import { Head } from "../../../../_ui/Head";
import { Records } from "../../../../_ui/lists";
import { Tag } from "../../../../_ui/parts";
import { StartCount } from "./StartCount";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.counts") };
}

export default async function CountsPage() {
  await requirePermission("stock.count");
  const [t, locale] = [await getTranslations(), (await getLocale()) as "id" | "en"];
  const [counts, categories] = await Promise.all([listCounts(100), countableCategories()]);
  return (
    <>
      <Head title={t("clinic.stock.item.counts")} hint={t("counts.subtitle")}><StartCount categories={categories} /></Head>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("common.name") }, { label: t("dispose.number") }, { label: t("counts.scope") }, { label: t("counts.started") }, { label: t("counts.counted"), end: true }, { label: t("counts.variance"), end: true }, { label: t("common.status") }]}
          rows={counts.map((c) => ({
            key: c.id, href: `/clinic/products/counts/${c.id}`, faint: c.status === "cancelled",
            cells: [
              c.name, <span key="n" className="tabular">{c.countNumber}</span>, c.categoryName ?? t("counts.wholePharmacy"), `${formatDate(c.startedAt, locale)} · ${c.startedBy}`,
              <span key="c" className="tabular">{c.counted} / {c.lines}</span>, <span key="v" className={`tabular ${c.variances > 0 ? "text-warning-ink" : ""}`}>{c.variances}</span>,
              <Tag key="s" tone={c.status === "counting" || c.status === "review" ? "accent" : "neutral"}>{t(`counts.status.${c.status}`)}</Tag>,
            ],
          }))}
          empty={t("counts.listEmpty")}
        />
      </div>
    </>
  );
}
