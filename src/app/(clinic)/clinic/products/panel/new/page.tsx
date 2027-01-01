import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { panelPharmacists, panelTaxInfo } from "@/lib/dal/panel";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { today } from "@/lib/format/date";
import { RecordBar } from "../../../../_ui/parts";
import { OrderForm } from "./OrderForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("panel.newEntry") };
}

export default async function NewPanelEntryPage() {
  const session = await requirePermission("panel.create");
  // Read first: it sets the timezone `today()` works in.
  const settings = await getSettings();
  const [t, pharmacists, tax] = [await getTranslations(), await panelPharmacists(), await panelTaxInfo()];
  return (
    <>
      <RecordBar over={t("panel.title")} title={t("panel.newEntry")} close="/clinic/products/panel" />
      <OrderForm today={today()} pharmacists={pharmacists} self={session.user.isPharmacist ? session.user.id : ""} tax={tax} held={settings.panelApprovalRequired && !session.user.isOwner} />
    </>
  );
}
