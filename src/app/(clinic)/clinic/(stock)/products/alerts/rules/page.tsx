import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { alertConfig } from "@/lib/dal/alerts";
import { requirePermission } from "@/lib/dal/session";
import { Head } from "../../../../../_ui/Head";
import { Panel, Tag } from "../../../../../_ui/parts";
import { column } from "../../../../../_ui/styles";
import { Rules } from "./Rules";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.rules") };
}

/** What this place counts as an alert. The two that are facts are shown and cannot be set. */
export default async function RulesPage() {
  await requirePermission("alerts.configure");
  const [t, config] = [await getTranslations(), await alertConfig()];
  return (
    <>
      <Head title={t("clinic.stock.item.rules")} hint={t("alertRules.subtitle")} />
      <div className={`${column} md:mx-0 md:px-8`}>
        <Panel title={t("alertRules.always")}>
          <ul className="flex flex-col gap-3 px-5 pt-1 pb-4 text-sm">
            {(["expired_stock", "out_of_stock"] as const).map((type) => (
              <li key={type}><span className="flex flex-wrap items-center gap-2"><span className="font-medium">{t(`alertType.${type}`)}</span><Tag tone="critical">{t("alertSeverity.critical")}</Tag></span><span className="text-muted">{t(`alertRules.fixed.${type}`)}</span></li>
            ))}
            <li className="border-t border-rule pt-3 text-muted">{t("alertRules.alwaysNote")}</li>
          </ul>
        </Panel>
        <Rules thresholds={config.thresholds} rules={config.rules} />
      </div>
    </>
  );
}
