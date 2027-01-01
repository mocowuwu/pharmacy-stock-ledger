import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { requirePermission } from "@/lib/dal/session";
import { transferTargets } from "@/lib/dal/transfers";
import { SendForm } from "./SendForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("transfers.new") };
}

export default async function NewTransferPage() {
  await requirePermission("stock.transfer");
  const [t, places] = [await getTranslations(), await transferTargets()];
  return (
    <>
      <PageHeader title={t("transfers.new")} subtitle={t("transfers.atOnce")} />
      {places.to.length === 0 ? <Card className="p-6"><EmptyState title={t("transfers.nowhere")} /></Card> : <SendForm from={places.from} to={places.to} />}
    </>
  );
}
