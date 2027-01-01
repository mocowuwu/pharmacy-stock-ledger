import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listCategories } from "@/lib/dal/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { Head } from "../../../../_ui/Head";
import { Records } from "../../../../_ui/lists";
import { AddCategory } from "./AddCategory";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.categories") };
}

export default async function CategoriesPage() {
  const session = await requirePermission("items.view");
  const [t, categories] = [await getTranslations(), await listCategories()];
  return (
    <>
      <Head title={t("clinic.stock.item.categories")} hint={t("categories.subtitle")}>{can(session.grant, "items.create") && <AddCategory />}</Head>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("common.name") }, { label: t("clinic.nav.products"), end: true }]}
          rows={categories.map((c) => ({ key: c.id, href: `/clinic/products?category=${c.id}`, cells: [c.name, <span key="n" className="tabular">{c.itemCount}</span>] }))}
          empty={t("categories.emptyBody")}
        />
      </div>
    </>
  );
}
