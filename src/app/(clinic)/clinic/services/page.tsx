import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { listServices } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { formatMoney } from "@/lib/format/money";
import { Icon } from "../../_ui/icons";
import { FilterSelect, Records, SearchBox } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { Categories } from "./Categories";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.services") };
}

export default async function ServicesPage({ searchParams }: PageProps<"/clinic/services">) {
  await requirePermission("clinic.manage");
  const t = await getTranslations();
  const query = await searchParams;
  const archived = query.show === "archived";
  const { categories, services } = await listServices({ archived });
  const words = (typeof query.q === "string" ? query.q : "").toLowerCase().split(/\s+/u).filter(Boolean);
  const place = new Map(categories.map((c, i) => [c.id, i]));
  const rows = services
    .filter((s) => (!query.category || s.categoryId === query.category) && words.every((w) => `${s.name} ${s.code}`.toLowerCase().includes(w)))
    .sort((a, b) => (place.get(a.categoryId) ?? 999) - (place.get(b.categoryId) ?? 999));
  return (
    <>
      <TitleBar title={t("clinic.nav.services")} actions={<Categories categories={categories} />}>
        <Link href="/clinic/services/new" className={create}><Icon name="plus" size={18} /> {t("clinic.service.new")}</Link>
        <SearchBox placeholder={t("clinic.service.search")} className="w-full sm:w-64" />
        <FilterSelect name="category" label={t("clinic.service.category")} options={[{ value: "", label: t("clinic.service.everyCategory") }, ...categories.map((c) => ({ value: c.id, label: c.name }))]} />
        <FilterSelect name="show" label={t("common.status")} options={[{ value: "", label: t("clinic.catalogue.active") }, { value: "archived", label: t("clinic.catalogue.archived") }]} />
      </TitleBar>
      <div className="sm:px-6">
        <Records find={false}
          columns={[{ label: t("common.name") }, { label: t("clinic.idCode") }, { label: t("clinic.service.category") }, { label: t("clinic.service.length") }, { label: t("clinic.service.onlineColumn") }, { label: t("common.price"), end: true }]}
          rows={rows.map((s) => {
            const category = categories.find((c) => c.id === s.categoryId);
            return {
              key: s.id, href: `/clinic/services/${s.id}`,
              cells: [
                s.name, s.code, category ? <span key="c" className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-sm" style={{ background: category.color }} />{category.name}</span> : "",
                [t("clinic.minutes", { n: s.durationMinutes }), s.days > 1 ? t("clinic.service.overDays", { n: s.days }) : null].filter(Boolean).join(" · "), t(s.onlineBookable ? "common.yes" : "common.no"),
                <span key="p" className="tabular">{formatMoney(s.price)}</span>,
              ],
            };
          })}
          empty={t(archived ? "clinic.catalogue.noArchived" : services.length ? "clinic.checkout.noMatch" : "clinic.service.none")}
        />
      </div>
    </>
  );
}
