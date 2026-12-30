import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ClinicError } from "@/lib/dal/clinic/book";
import { orderChoices, orderDetail } from "@/lib/dal/clinic/orders";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { RecordBar } from "../../../../_ui/parts";
import { column } from "../../../../_ui/styles";
import { OrderForm } from "../../OrderForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.order.edit") };
}

export default async function EditOrderPage({ params }: PageProps<"/clinic/orders/[id]/edit">) {
  await requirePermission("clinic.manage");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const order = await orderDetail(id).catch((error) => { if (error instanceof ClinicError) return null; throw error; });
  if (!order) notFound();
  if (order.closedAt || order.cancelledAt || order.lines.some((l) => l.qtyReceived > 0)) redirect(`/clinic/orders/${id}`);
  const [t, { suppliers }] = await Promise.all([getTranslations(), orderChoices()]);
  return (
    <>
      <RecordBar over={t("clinic.order.edit")} title={order.orderNumber} close={`/clinic/orders/${id}`} back />
      <div className={column}>
        <OrderForm suppliers={suppliers} initial={{ id, supplierId: order.supplierId, dueOn: order.dueOn, shipping: order.shipping, comment: order.comment, lines: order.lines.map((l) => ({ itemId: l.itemId, name: l.name, unit: l.unit, qty: l.qtyOrdered, unitCost: l.unitCost })) }} />
      </div>
    </>
  );
}
