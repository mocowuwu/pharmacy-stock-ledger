import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { moduleFlags } from "@/lib/catalogue/modules";
import { listCategories } from "@/lib/dal/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { RecordBar } from "../../../_ui/parts";
import { offeredClasses } from "../_parts/classes";
import { ProductForm } from "../_parts/ProductForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.product.new") };
}

export default async function NewProductPage() {
  const session = await requirePermission("items.create");
  const [t, categories, settings] = [await getTranslations(), await listCategories(), await getSettings()];
  return (
    <>
      <RecordBar over={t("clinic.nav.products")} title={t("clinic.product.new")} close="/clinic/products" />
      <ProductForm
        id={null} categories={categories} drugClasses={offeredClasses(moduleFlags(settings))} canPrice={can(session.grant, "items.set_price")} tax={settings.taxEnabled}
        initial={{ genericName: "", brandName: "", strength: "", form: "tablet", unit: "", drugClass: "bebas", categoryId: "", packSize: "", nie: "", defaultPrice: null, reorderPoint: "0", reorderQty: "", minShelfLifeDays: "", isTaxExempt: false, code: "", notes: "" }}
      />
    </>
  );
}
