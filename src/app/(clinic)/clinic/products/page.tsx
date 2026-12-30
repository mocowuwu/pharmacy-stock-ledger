import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listCategories } from "@/lib/dal/catalogue";
import { listProducts } from "@/lib/dal/clinic/orders";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { Icon } from "../../_ui/icons";
import { FilterSelect, Pager, Records, SearchBox } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { productTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.products") };
}

/** The pharmacy's own catalogue: the clinic sells from the same shelf, so there is no second list to keep. */
export default async function ProductsPage({ searchParams }: PageProps<"/clinic/products">) {
  const session = await requirePermission("items.view");
  const t = await getTranslations();
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : "");
  const page = Math.max(1, Math.trunc(Number(text("page"))) || 1);
  const [{ rows, pages }, categories] = await Promise.all([
    listProducts({ query: text("q"), categoryId: isUuid(text("category")) ? text("category") : null, archived: text("status") === "archived", page }), listCategories(),
  ]);
  return (
    <>
      <TitleBar title={t("clinic.nav.products")} tabs={productTabs(t, session.grant, "list")}>
        {can(session.grant, "items.create") && <Link href="/items/new" className={create}><Icon name="plus" size={18} /> {t("clinic.product.new")}</Link>}
        <SearchBox placeholder={t("clinic.product.search")} className="w-full sm:w-72" />
        <FilterSelect name="category" label={t("items.category")} options={[{ value: "", label: t("clinic.service.everyCategory") }, ...categories.map((c) => ({ value: c.id, label: c.name }))]} />
        <FilterSelect name="status" label={t("common.status")} options={[{ value: "", label: t("items.statusActive") }, { value: "archived", label: t("items.statusArchived") }]} />
      </TitleBar>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("common.name") }, { label: t("items.code") }, { label: t("items.brandName") }, { label: t("items.category") }, { label: t("clinic.product.inStock"), end: true }, { label: t("common.price"), end: true }]}
          rows={rows.map((r) => ({
            key: r.id, href: `/clinic/products/${r.id}`,
            cells: [
              r.name, <span key="c" className="tabular">{r.code}</span>, r.brand, r.category,
              <span key="s" className={`tabular ${r.onHand === 0 ? "text-critical" : ""}`}>{r.onHand} {r.unit}</span>, <span key="p" className="tabular">{r.price == null ? "" : formatMoney(r.price)}</span>,
            ],
          }))}
          empty={t(text("q") || text("category") ? "clinic.checkout.noMatch" : "items.empty")}
        />
        <Pager page={page} pages={pages} />
      </div>
    </>
  );
}
