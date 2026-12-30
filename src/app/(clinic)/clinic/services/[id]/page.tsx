import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ClinicError } from "@/lib/dal/clinic/book";
import { readServiceForm } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { TitleBar } from "../../../_ui/parts";
import { ServiceForm } from "./ServiceForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.services") };
}

export default async function ServicePage({ params }: PageProps<"/clinic/services/[id]">) {
  await requirePermission("clinic.manage");
  const { id } = await params;
  if (id !== "new" && !isUuid(id)) notFound();
  const t = await getTranslations();
  const data = await readServiceForm(id === "new" ? null : id).catch((error) => {
    if (error instanceof ClinicError) return null;
    throw error;
  });
  if (!data) notFound();
  return (
    <>
      <TitleBar title={data.service?.name ?? t("clinic.service.new")} />
      <div className="mx-auto w-full max-w-3xl p-3 sm:p-5"><ServiceForm data={data} /></div>
    </>
  );
}
