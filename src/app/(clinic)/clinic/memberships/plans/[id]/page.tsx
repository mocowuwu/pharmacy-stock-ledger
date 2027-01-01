import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { offerChoices, readPlan } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { RecordBar } from "../../../../_ui/parts";
import { column } from "../../../../_ui/styles";
import { PlanForm } from "./PlanForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.membership.plans") };
}

export default async function PlanPage({ params }: PageProps<"/clinic/memberships/plans/[id]">) {
  await requirePermission("clinic.manage");
  const { id } = await params;
  const [t, choices, plan] = await Promise.all([getTranslations(), offerChoices(), id === "new" ? null : readPlan(id).catch(() => null)]);
  if (id !== "new" && !plan) notFound();
  return (
    <>
      <RecordBar over={plan ? t("clinic.membership.editPlan") : undefined} title={plan ? plan.name : t("clinic.membership.newPlan")} close="/clinic/memberships/plans" />
      <div className={column}><PlanForm services={choices.services} initial={plan} archived={plan?.archivedAt != null} /></div>
    </>
  );
}
