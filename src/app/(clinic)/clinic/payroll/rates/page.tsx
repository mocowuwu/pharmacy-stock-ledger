import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { CommissionRule } from "@/lib/clinic/enums";
import { readRates } from "@/lib/dal/clinic/staff";
import { requirePermission } from "@/lib/dal/session";
import { formatMoney } from "@/lib/format/money";
import { Records } from "../../../_ui/lists";
import { Panel, TitleBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { payrollTabs } from "../tabs";
import { GeneralExceptions, Profiles } from "./Rates";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.payroll.rates") };
}

export default async function RatesPage() {
  await requirePermission("clinic.payroll");
  const t = await getTranslations();
  const { people, profiles, general, services } = await readRates();
  const rule = (r: CommissionRule | undefined) => (!r || r.mode === "none" ? "–" : r.mode === "fixed" ? `${r.bps / 100}%` : r.mode === "amount" ? t("clinic.payroll.amountEach", { amount: formatMoney(r.amount ?? 0) }) : `${Math.min(...r.tiers.map((x) => x.bps)) / 100}–${Math.max(...r.tiers.map((x) => x.bps)) / 100}%`);
  return (
    <>
      <TitleBar title={t("clinic.nav.payroll")} tabs={payrollTabs(t)} />
      <div className={column}>
        <Panel title={t("clinic.payroll.perPerson")}>
          <Records
            columns={[{ label: t("common.name") }, { label: t("clinic.payroll.wage") }, { label: t("clinic.report.col.services"), end: true }, { label: t("clinic.report.col.products"), end: true }, { label: t("clinic.payroll.profile") }]}
            rows={people.map((p) => {
              const rates = profiles.find((x) => x.id === p.pay?.profileId) ?? p.pay;
              return {
                key: p.id, href: `/clinic/employees/${p.id}/pay`,
                cells: [
                  p.name, p.contractor ? t("clinic.employee.contractorTag") : !p.pay ? t("clinic.payroll.notSet") : p.pay.hourly != null ? t("clinic.payroll.perHour", { amount: formatMoney(p.pay.hourly) }) : formatMoney(p.pay.fixed),
                  p.pay ? rule(rates?.service) : "", p.pay ? rule(rates?.product) : "", p.profile ?? "",
                ],
              };
            })}
            empty={t("clinic.employee.none")}
          />
        </Panel>
        <Profiles profiles={profiles.map(({ id, name, service, product, packageSale }) => ({ id, name, service, product, packageSale }))} />
        <GeneralExceptions initial={general.map(({ serviceId, itemId, percent, value, name }) => ({ serviceId, itemId, percent, value, name }))} services={services} />
      </div>
    </>
  );
}
