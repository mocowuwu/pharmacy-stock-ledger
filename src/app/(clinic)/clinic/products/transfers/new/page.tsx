import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requirePermission } from "@/lib/dal/session";
import { transferTargets } from "@/lib/dal/transfers";
import { RecordBar } from "../../../../_ui/parts";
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
      <RecordBar over={t("transfers.one")} title={t("transfers.new")} close="/clinic/products/transfers" />
      <SendForm from={places.from} to={places.to} />
    </>
  );
}
