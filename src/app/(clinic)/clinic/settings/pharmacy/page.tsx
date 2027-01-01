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

/** What the pharmacy side shows, prints and allows. PPN has a page of its own; appointments and treatments come first. */
export default async function PharmacySettingsPage() {
  await requirePermission("settings.manage");
  const s = await getSettings();
  const switches = (["clinic", ...MODULES.filter((key) => key !== "tax" && key !== "clinic")] as const).map((key) => ({ key, column: MODULE_SETTING[key] }));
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
