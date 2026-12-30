import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { orderChoices } from "@/lib/dal/clinic/orders";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { isUuid } from "@/lib/format/ids";
import { TitleBar } from "../../../_ui/parts";
import { productTabs } from "../../products/tabs";
import { Labels } from "./Labels";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.label.title") };
}

/** Shelf and price labels, for a label printer's roll or a sheet of A4. */
export default async function LabelsPage({ searchParams }: PageProps<"/clinic/orders/labels">) {
  const session = await requirePermission("clinic.manage");
  const [t, settings, query] = [await getTranslations(), await getSettings(), await searchParams];
  const asked = new Map(
    String(query.items ?? "").split(",").map((part) => part.split(":")).filter(([id, n]) => isUuid(id) && /^\d{1,3}$/u.test(n ?? "")).map(([id, n]) => [id, Math.max(1, Number(n))] as const),
  );
  const { items } = await orderChoices([...asked.keys()]);
  return (
    <>
      <TitleBar title={t("clinic.nav.products")} tabs={productTabs(t, session.grant, "labels")}><p className="text-sm text-muted">{t("clinic.label.intro")}</p></TitleBar>
      <Labels business={settings.businessName || t("app.name")} initial={items.map((i) => ({ id: i.id, name: i.name, price: i.price, barcode: i.barcode, qty: asked.get(i.id)! }))} />
    </>
  );
}
