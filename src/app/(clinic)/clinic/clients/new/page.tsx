import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { clientWords } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { ClientForm } from "../ClientForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.client.new") };
}

export default async function NewClientPage() {
  const session = await requirePermission("clinic.clients");
  const [t, words] = await Promise.all([getTranslations(), clientWords()]);
  return (
    <>
      <RecordBar title={t("clinic.client.new")} close="/clinic/clients" />
      <div className={column}><ClientForm id={null} initial={{ firstName: "", remindBy: "whatsapp" }} referrer={null} words={words} mayPrice={can(session.grant, "clinic.price")} mayNumber={can(session.grant, "clinic.manage")} /></div>
    </>
  );
}
