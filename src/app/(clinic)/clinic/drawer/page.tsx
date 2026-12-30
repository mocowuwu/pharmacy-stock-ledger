import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { readDrawer } from "@/lib/dal/clinic/money";
import { requirePermission } from "@/lib/dal/session";
import { Icon } from "../../_ui/icons";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { Counts } from "./Lists";
import { drawerTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.drawer") };
}

export default async function DrawerPage() {
  const session = await requirePermission("clinic.drawer");
  const t = await getTranslations();
  const { counts, last, mayVoid } = await readDrawer();
  return (
    <>
      <TitleBar title={t("clinic.nav.drawer")} tabs={drawerTabs(t, can(session.grant, "clinic.manage"))}>
        <Link href="/clinic/drawer/count" className={create}><Icon name="plus" size={18} /> {t("clinic.drawer.count")}</Link>
      </TitleBar>
      <div className="sm:px-6"><Counts rows={counts} undo={mayVoid ? last : null} /></div>
    </>
  );
}
