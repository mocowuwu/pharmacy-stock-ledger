import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { orderChoices } from "@/lib/dal/clinic/orders";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { OrderForm } from "../OrderForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.order.new") };
}

export default async function NewOrderPage({ searchParams }: PageProps<"/clinic/orders/new">) {
  await requirePermission("clinic.manage");
  const [t, query] = [await getTranslations(), await searchParams];
  const asked = new Map(
    String(query.items ?? "").split(",").map((part) => part.split(":")).filter(([id, n]) => isUuid(id) && /^\d{1,5}$/u.test(n ?? "")).map(([id, n]) => [id, Math.max(1, Number(n))] as const),
  );
  const { suppliers, items } = await orderChoices([...asked.keys()]);
  const supplierId = suppliers.find((s) => s.id === query.supplier)?.id ?? "";
  return (
    <>
      <RecordBar title={t("clinic.order.new")} close="/clinic/orders" />
      <div className={column}>
        <OrderForm suppliers={suppliers} initial={{ id: null, supplierId, dueOn: null, shipping: 0, comment: null, lines: items.map((i) => ({ itemId: i.id, name: i.name, unit: i.unit, qty: asked.get(i.id)!, unitCost: i.unitCost })) }} />
      </div>
    </>
  );
}
