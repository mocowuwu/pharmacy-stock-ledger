import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requirePermission } from "@/lib/dal/session";
import { TitleBar } from "../../../_ui/parts";
import { ClientForm } from "../ClientForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.client.new") };
}

export default async function NewClientPage() {
  await requirePermission("clinic.clients");
  const t = await getTranslations();
  return (
    <>
      <TitleBar title={t("clinic.client.new")} />
      <div className="mx-auto w-full max-w-3xl p-3 sm:p-5"><ClientForm id={null} initial={{ firstName: "", remindBy: "whatsapp" }} referrer={null} /></div>
    </>
  );
}
