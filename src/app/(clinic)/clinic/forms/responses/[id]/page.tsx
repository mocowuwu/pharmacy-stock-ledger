import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintButton } from "@/components/PrintButton";
import { readFormResponse } from "@/lib/dal/clinic/clients";
import { clinicLook } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { formatDateTime } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { FormView } from "../../../../_ui/FormView";
import { RecordBar } from "../../../../_ui/parts";
import { outline } from "../../../../_ui/styles";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.forms") };
}

export default async function FormResponsePage({ params }: PageProps<"/clinic/forms/responses/[id]">) {
  const session = await requirePermission("clinic.records");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const look = await clinicLook(session.branch.id);
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const row = await readFormResponse(id);
  if (!row) notFound();
  const { response } = row;
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 15mm; } }"}</style>
      <RecordBar over={t("clinic.form.one")} title={response.formName} close="/clinic/forms/responses">
        <span className="ml-auto flex items-center gap-2 py-1.5">{row.files.length > 0 && <a href={`/clinic/forms/responses/${id}/files`} className={outline}>{t("clinic.form.downloadFiles")}</a>}<PrintButton label={t("clinic.book.print")} /></span>
      </RecordBar>
      <div className="flex flex-1 flex-col">
        <div className="mx-auto w-full max-w-[42rem] px-4 py-3 text-sm sm:px-7 print:max-w-none print:p-0">
          <p><Link href={`/clinic/clients/${response.clientId}?tab=forms`} className="font-medium text-accent">{row.client}</Link> <span className="tabular text-muted">{row.clientNumber}</span></p>
          <p className="tabular text-muted">{row.by ? t("clinic.form.takenBy", { when: formatDateTime(response.createdAt, locale), name: row.by }) : t("clinic.form.byClient", { when: formatDateTime(response.createdAt, locale) })}</p>
        </div>
        <FormView name={response.formName} subheading={row.subheading} color={row.color} fields={response.fields} answers={response.answers} links={row.files} brand={look.brand} logo={row.showLogo ? look.logo : null} />
      </div>
    </>
  );
}
