import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintLetterhead } from "@/app/(app)/reports/RangePicker";
import { Alert } from "@/app/(clinic)/_ui/form";
import { paperOf } from "@/lib/dal/branches";
import { readPayroll } from "@/lib/dal/clinic/staff";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { Payslips } from "./Payslips";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.payroll") };
}

export default async function PayrollRunPage({ params }: PageProps<"/clinic/payroll/[id]">) {
  const session = await requirePermission("clinic.payroll");
  const { id } = await params;
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const [run, settings] = [isUuid(id) ? await readPayroll(id) : null, await getSettings()];
  if (!run) notFound();
  // A run of one clinic's own is on that clinic's paper.
  const paper = run.branchId ? await paperOf(run.branchId) : { business: settings.businessName, address: settings.businessAddress };
  const period = `${formatDate(run.fromDay, locale)} – ${formatDate(run.toDay, locale)}`;
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <RecordBar over={t("clinic.nav.payroll")} title={period} close="/clinic/payroll" />
      <div className={`${column} max-w-[60rem]! print:max-w-none! print:p-0`}>
        {run.voidedAt && <Alert tone="warning">{t("clinic.payroll.voided", { when: formatDateTime(run.voidedAt, locale) })}</Alert>}
        {run.together && <p className="text-sm text-muted print:hidden">{t("clinic.payroll.together")}</p>}
        <Payslips
          run={{ id: run.id, payDay: formatDate(run.payDay, locale), comment: run.comment, latest: run.latest, voided: run.voidedAt != null }} people={run.people}
          letterhead={<PrintLetterhead business={paper.business || t("app.name")} address={paper.address} title={t("clinic.nav.payroll")} period={period} printedBy={t("reports.printedBy", { name: session.user.fullName, when: formatDateTime(new Date(), locale) })} />}
        />
      </div>
    </>
  );
}
