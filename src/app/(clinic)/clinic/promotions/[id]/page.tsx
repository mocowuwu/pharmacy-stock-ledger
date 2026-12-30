import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { offerChoices, readPromotion } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { PromotionForm } from "./PromotionForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.promotions") };
}

export default async function PromotionPage({ params, searchParams }: PageProps<"/clinic/promotions/[id]">) {
  await requirePermission("clinic.manage");
  const t = await getTranslations();
  const { id } = await params;
  const { from } = await searchParams;
  const source = id === "new" ? (typeof from === "string" && isUuid(from) ? from : null) : id;
  const [choices, found] = await Promise.all([offerChoices(), source ? readPromotion(source).catch(() => null) : null]);
  if (id !== "new" && !found) notFound();
  if (id !== "new" && found!.used > 0) redirect(`/clinic/promotions/new?from=${id}`);
  return (
    <>
      <RecordBar over={id === "new" ? undefined : t("clinic.promotion.edit")} title={id === "new" ? t(source ? "clinic.promotion.copyTitle" : "clinic.promotion.new") : found!.promotion.name} close="/clinic/promotions" />
      <div className={column}><PromotionForm id={id === "new" ? null : id} copied={id === "new" && source != null} choices={choices} initial={found?.promotion ?? null} products={found?.products ?? []} /></div>
    </>
  );
}
