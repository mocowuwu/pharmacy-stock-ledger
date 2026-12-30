import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { REPORT_CATEGORIES, type ReportCategory } from "@/lib/clinic/reporting/catalogue";
import { reportLibrary } from "@/lib/dal/clinic/reports";
import { requirePermission } from "@/lib/dal/session";
import { Icon, type IconName } from "../../_ui/icons";
import { Records } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { Star } from "./_ui/Star";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.reports") };
}

const ICONS: Record<ReportCategory, IconName> = {
  sales: "money", clients: "clients", services: "services", products: "orders", employees: "employees", giftCards: "giftCards", online: "bookingPage", accounting: "expenses", marketing: "campaigns",
};

/** The library: categories on the left, their reports on the right, a star to keep one at hand. */
export default async function ReportsPage({ searchParams }: PageProps<"/clinic/reports">) {
  await requirePermission("clinic.view");
  const t = await getTranslations();
  const asked = (await searchParams).show;
  const reports = await reportLibrary();
  const favorites = reports.filter((r) => r.starred);
  const present = REPORT_CATEGORIES.filter((c) => reports.some((r) => r.category === c));
  const show = asked === "favorites" ? "favorites" : present.find((c) => c === asked) ?? (favorites.length > 0 ? "favorites" : present[0]);
  const list = show === "favorites" ? favorites : reports.filter((r) => r.category === show);
  return (
    <>
      <TitleBar title={t("clinic.nav.reports")} />
      <div className="flex flex-1 flex-col md:flex-row">
        <nav aria-label={t("clinic.report.categories")} className="flex shrink-0 overflow-x-auto border-rule max-md:border-b md:w-52 md:flex-col md:border-r md:py-3">
          {(["favorites", ...present] as const).map((key) => (
            <Link key={key} href={`/clinic/reports?show=${key}`} aria-current={show === key ? "page" : undefined} className={`flex min-h-11 shrink-0 items-center px-5 text-sm font-medium whitespace-nowrap pointer-fine:min-h-9 ${show === key ? "bg-accent-soft text-accent" : "hover:bg-surface-2"}`}>
              {t(`clinic.report.category.${key}`)}
            </Link>
          ))}
        </nav>
        <div className="min-w-0 flex-1 sm:px-4">
          <Records
            columns={[{ label: t("clinic.report.nameAndHint") }, { label: t("clinic.report.pick.category"), wide: true }, { label: "" }]}
            rows={list.map((r) => {
              const title = t(`clinic.report.names.${r.key}.title`);
              return {
                key: r.key, href: `/clinic/reports/${r.key}`, lead: <Icon name={ICONS[r.category]} size={20} className="text-(--clinic-icon) max-sm:hidden" />,
                cells: [
                  <span key="n" className="block max-w-xl pr-10 @min-[44rem]:pr-0">{title}<span className="block text-[0.8125rem] text-muted">{t(`clinic.report.names.${r.key}.hint`)}</span></span>,
                  t(`clinic.report.category.${r.category}`),
                  <span key="s" className="absolute top-1.5 right-1.5 @min-[44rem]:static"><Star report={r.key} name={title} on={r.starred} /></span>,
                ],
              };
            })}
            empty={t("clinic.report.noFavorites")}
          />
        </div>
      </div>
    </>
  );
}
