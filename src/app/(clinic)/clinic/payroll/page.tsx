import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { listPayrolls } from "@/lib/dal/clinic/staff";
import { requirePermission } from "@/lib/dal/session";
import { formatDate } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Icon } from "../../_ui/icons";
import { Records } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { payrollTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.payroll") };
}

export default async function PayrollPage() {
  await requirePermission("clinic.payroll");
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const { runs } = await listPayrolls();
  return (
    <>
      <TitleBar title={t("clinic.nav.payroll")} tabs={payrollTabs(t)}><Link href="/clinic/payroll/new" className={create}><Icon name="plus" size={18} /> {t("clinic.payroll.new")}</Link></TitleBar>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("clinic.payroll.period") }, { label: t("clinic.payroll.payDay") }, { label: t("clinic.nav.employees") }, { label: t("common.notes") }, { label: t("clinic.payroll.totalPay"), end: true }]}
          rows={runs.map((r) => ({
            key: r.id, href: `/clinic/payroll/${r.id}`,
            cells: [`${formatDate(r.from, locale)} – ${formatDate(r.to, locale)}`, formatDate(r.payDay, locale), t("clinic.payroll.people", { count: r.people }), r.comment ?? "", <span key="t" className="tabular">{formatMoney(r.total)}</span>],
          }))}
          empty={t("clinic.payroll.none")}
        />
        <p className="px-5 py-4 text-sm text-muted">{t("clinic.payroll.noTax")}</p>
      </div>
    </>
  );
}
