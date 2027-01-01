import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { orderChoices } from "@/lib/dal/clinic/orders";
import { clinicLook } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { Head } from "../../../../_ui/Head";
import { Labels } from "./Labels";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.labels") };
}

/** Shelf and price labels, for a label printer's roll or a sheet of A4. */
export default async function LabelsPage({ searchParams }: PageProps<"/clinic/orders/labels">) {
  const session = await requirePermission("clinic.manage");
  const [t, look, query] = [await getTranslations(), await clinicLook(session.branch.id), await searchParams];
  const asked = new Map(
    String(query.items ?? "").split(",").map((part) => part.split(":")).filter(([id, n]) => isUuid(id) && /^\d{1,3}$/u.test(n ?? "")).map(([id, n]) => [id, Math.max(1, Number(n))] as const),
  );
  const { items } = await orderChoices([...asked.keys()]);
  return (
    <>
      <Head title={t("clinic.stock.item.labels")} hint={t("clinic.label.intro")} />
      <Labels business={look.brand} initial={items.map((i) => ({ id: i.id, name: i.name, price: i.price, barcode: i.barcode, qty: asked.get(i.id)! }))} />
    </>
  );
}
