import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readDrawer } from "@/lib/dal/clinic/money";
import { requirePermission } from "@/lib/dal/session";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { CountForm } from "../CountForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.drawer.count") };
}

export default async function CountDrawerPage() {
  const session = await requirePermission("clinic.drawer");
  const t = await getTranslations();
  const { now, options } = await readDrawer();
  return (
    <>
      <RecordBar over={t("clinic.nav.drawer")} title={t("clinic.drawer.count")} close="/clinic/drawer" />
      <div className={column}><CountForm now={now} denominations={options.denominations} by={session.user.fullName} /></div>
    </>
  );
}
