import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MODULE_SETTING, MODULES } from "@/lib/catalogue/modules";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { PharmacyForm } from "./PharmacyForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.pharmacy") };
}

/** What the pharmacy side shows, prints and allows. PPN and the clinic itself have a switch elsewhere. */
export default async function PharmacySettingsPage() {
  await requirePermission("settings.manage");
  const s = await getSettings();
  const switches = MODULES.filter((key) => key !== "tax" && key !== "clinic").map((key) => ({ key, column: MODULE_SETTING[key] }));
  return (
    <PharmacyForm
      switches={switches} taxOn={s.taxEnabled}
      initial={{
        ...Object.fromEntries(switches.map(({ column }) => [column, s[column]])),
        receiptLocale: s.receiptLocale === "en" ? "en" : "id", receiptFooter: s.receiptFooter ?? "", allowReturnRestock: s.allowReturnRestock, allowNegativeStock: s.allowNegativeStock,
        panelTaxDefault: s.panelTaxDefault, panelApprovalRequired: s.panelApprovalRequired,
      }}
    />
  );
}
