import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { moduleFlags } from "@/lib/catalogue/modules";
import { getItem, listCategories } from "@/lib/dal/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { isUuid } from "@/lib/format/ids";
import { RecordBar } from "../../../../_ui/parts";
import { offeredClasses } from "../../_parts/classes";
import { ProductForm } from "../../_parts/ProductForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.product.edit") };
}

export default async function EditProductPage({ params }: PageProps<"/clinic/products/[id]/edit">) {
  const session = await requirePermission("items.edit");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const product = await getItem(id);
  const [t, item, categories, settings] = [await getTranslations(), product, await listCategories(product ?? undefined), await getSettings()];
  if (!item) notFound();
  const text = (value: number | null) => (value == null ? "" : String(value));
  return (
    <>
      <RecordBar over={t("clinic.product.edit")} title={[item.genericName, item.strength].filter(Boolean).join(" ")} close={`/clinic/products/${id}`} />
      <ProductForm
        id={id} categories={categories} drugClasses={offeredClasses(moduleFlags(settings), item.drugClass)} canPrice={can(session.grant, "items.set_price")} tax={settings.taxEnabled}
        initial={{
          genericName: item.genericName, brandName: item.brandName ?? "", strength: item.strength ?? "", form: item.form, unit: item.unit, drugClass: item.drugClass, categoryId: item.categoryId ?? "", packSize: text(item.packSize), nie: item.nie ?? "",
          defaultPrice: item.defaultPrice || null, reorderPoint: text(item.reorderPoint), reorderQty: text(item.reorderQty), minShelfLifeDays: text(item.minShelfLifeDays), isTaxExempt: item.isTaxExempt, code: item.code, notes: item.notes ?? "",
        }}
      />
    </>
  );
}
