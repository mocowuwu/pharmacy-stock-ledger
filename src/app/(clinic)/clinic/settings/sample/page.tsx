import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { demoDataSummary, RESET_CONFIRMATION } from "@/lib/dal/maintenance";
import { requirePermission } from "@/lib/dal/session";
import { Panel } from "../../../_ui/parts";
import { ClearSample } from "./ClearSample";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.sample") };
}

/** The one thing here that throws data away: the sample catalogue, before real items go in. The owner's alone. */
export default async function SamplePage() {
  const session = await requirePermission("settings.manage");
  if (!session.user.isOwner) notFound();
  const [t, held] = [await getTranslations(), await demoDataSummary()];
  return (
    <Panel title={t("clinic.settings.item.sample")}>
      <div className="flex flex-col gap-3 px-5 pb-5 text-sm">
        <p>{t("settings.demoHint", { items: held.items, batches: held.batches, sales: held.sales })}</p>
        <p className="text-muted">{t("settings.demoKeeps")} {t("clinic.settings.sampleClinic")}</p>
        {session.branches.length > 1 && <p className="font-medium">{t("clinic.settings.sampleEvery")}</p>}
        <ClearSample phrase={RESET_CONFIRMATION} />
      </div>
    </Panel>
  );
}
