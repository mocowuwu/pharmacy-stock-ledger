import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintButton } from "@/components/PrintButton";
import { readFormResponse } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { FormView } from "../../../../_ui/FormView";
import { TitleBar } from "../../../../_ui/parts";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.forms") };
}

export default async function FormResponsePage({ params }: PageProps<"/clinic/forms/responses/[id]">) {
  await requirePermission("clinic.records");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const settings = await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const row = await readFormResponse(id);
  if (!row) notFound();
  const { response } = row;
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 15mm; } }"}</style>
      <TitleBar title={response.formName} actions={<PrintButton label={t("clinic.book.print")} />} />
      <div className="mx-auto w-full max-w-3xl p-3 sm:p-5 print:max-w-none print:p-0">
        <div className="mb-3 text-sm">
          <p className="hidden font-semibold print:block">{settings.businessName || t("app.name")}</p>
          <p><Link href={`/clinic/clients/${response.clientId}?tab=forms`} className="font-semibold text-accent">{row.client}</Link> <span className="tabular text-muted">{row.clientNumber}</span></p>
          <p className="tabular text-muted">{t("clinic.form.takenBy", { when: formatDateTime(response.createdAt, locale), name: row.by })}</p>
        </div>
        <FormView name={response.formName} subheading={row.subheading} color={row.color} fields={response.fields} answers={response.answers} />
      </div>
    </>
  );
}
