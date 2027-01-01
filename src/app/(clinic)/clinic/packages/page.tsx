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

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.packages") };
}

export default async function PackagesPage({ searchParams }: PageProps<"/clinic/packages">) {
  await requirePermission("clinic.manage");
  const t = await getTranslations();
  const query = await searchParams;
  const archived = query.show === "archived";
  const { packages } = await listServices({ archived });
  const categories = [...new Set(packages.map((p) => p.category).filter((c) => c != null))].sort((a, b) => a.localeCompare(b));
  const text = (typeof query.q === "string" ? query.q : "").trim().toLowerCase();
  const rows = packages
    .filter((p) => (!query.category || p.category === query.category) && p.name.toLowerCase().includes(text))
    .sort((a, b) => (a.category ?? "").localeCompare(b.category ?? "") || a.name.localeCompare(b.name));
  return (
    <>
      <TitleBar title={t("clinic.nav.packages")}>
        <Link href="/clinic/packages/new" className={create}><Icon name="plus" size={18} /> {t("clinic.package.new")}</Link>
        <SearchBox placeholder={t("clinic.package.search")} className="w-full sm:w-64" />
        {categories.length > 0 && <FilterSelect name="category" label={t("clinic.service.category")} options={[{ value: "", label: t("clinic.service.everyCategory") }, ...categories.map((c) => ({ value: c, label: c }))]} />}
        <FilterSelect name="show" label={t("common.status")} options={[{ value: "", label: t("clinic.catalogue.active") }, { value: "archived", label: t("clinic.catalogue.archived") }]} />
      </TitleBar>
      <div className="sm:px-6">
        <Records find={false}
          columns={[{ label: t("common.name") }, { label: t("clinic.service.category") }, { label: t("clinic.package.contents") }, { label: t("common.price"), end: true }]}
          rows={rows.map((p) => ({
            key: p.id, href: `/clinic/packages/${p.id}`,
            cells: [p.name, p.category ?? "", [...p.items, ...p.products].map((i) => `${i.qty} × ${i.name}`).join(", "), <span key="p" className="tabular">{formatMoney(p.price)}</span>],
          }))}
          empty={t(archived ? "clinic.catalogue.noArchived" : packages.length ? "clinic.checkout.noMatch" : "clinic.package.none")}
        />
      </div>
    </>
  );
}
