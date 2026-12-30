import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { readRates } from "@/lib/dal/clinic/staff";
import { requirePermission } from "@/lib/dal/session";
import { TitleBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { payrollTabs } from "../tabs";
import { PayrollSettings } from "./PayrollSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.payroll") };
}

export default async function PayrollSettingsPage() {
  const session = await requirePermission("clinic.payroll");
  const [t, { options }] = await Promise.all([getTranslations(), readRates()]);
  return (
    <>
      <TitleBar title={t("clinic.nav.payroll")} tabs={payrollTabs(t)} />
      <div className={column}>
        {can(session.grant, "clinic.manage") ? <PayrollSettings initial={options} /> : <p className="text-sm text-muted">{t("clinic.payroll.settingsNeed")}</p>}
      </div>
    </>
  );
}
