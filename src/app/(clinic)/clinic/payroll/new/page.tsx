import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { listPayrolls } from "@/lib/dal/clinic/staff";
import { requirePermission } from "@/lib/dal/session";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { RunForm } from "../RunForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.payroll.new") };
}

export default async function NewPayrollPage() {
  await requirePermission("clinic.payroll");
  const [t, { next, today, stillIn, pendingOvertime }] = await Promise.all([getTranslations(), listPayrolls()]);
  return (
    <>
      <RecordBar title={t("clinic.payroll.new")} close="/clinic/payroll" />
      <div className={column}><RunForm next={next} today={today} stillIn={stillIn} pendingOvertime={pendingOvertime} /></div>
    </>
  );
}
