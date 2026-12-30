import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { listPlans } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { formatMoney } from "@/lib/format/money";
import { Icon } from "../../../_ui/icons";
import { FilterSelect, Records } from "../../../_ui/lists";
import { TitleBar } from "../../../_ui/parts";
import { create } from "../../../_ui/styles";
import { membershipTabs } from "../parts";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.membership.plans") };
}

export default async function PlansPage({ searchParams }: PageProps<"/clinic/memberships/plans">) {
  await requirePermission("clinic.manage");
  const t = await getTranslations();
  const archived = (await searchParams).show === "archived";
  const plans = await listPlans({ archived });
  return (
    <>
      <TitleBar title={t("clinic.nav.memberships")} tabs={membershipTabs(t, true)}>
        <Link href="/clinic/memberships/plans/new" className={create}><Icon name="plus" size={18} /> {t("clinic.membership.newPlan")}</Link>
        <FilterSelect name="show" label={t("common.status")} options={[{ value: "", label: t("clinic.catalogue.active") }, { value: "archived", label: t("clinic.catalogue.archived") }]} />
      </TitleBar>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("clinic.membership.name") }, { label: t("clinic.idCode") }, { label: t("common.price"), end: true }, { label: t("clinic.membership.bills") }, { label: t("clinic.nav.services") }, { label: t("clinic.membership.members"), end: true }]}
          rows={plans.map((p) => ({
            key: p.id, href: `/clinic/memberships/plans/${p.id}`,
            cells: [
              p.name, p.code ?? "", <span key="p" className="tabular">{formatMoney(p.price)}</span>, t("clinic.membership.every", { n: p.everyMonths }),
              p.services.map((s) => (s.qty === 0 ? t("clinic.membership.unlimitedOf", { name: s.name }) : `${s.qty} × ${s.name}`)).join(", "), <span key="m" className="tabular">{p.members}</span>,
            ],
          }))}
          empty={t(archived ? "clinic.catalogue.noArchived" : "clinic.membership.noPlans")}
        />
      </div>
    </>
  );
}
