import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { listServices, readClinicSettings } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { Panel } from "../../../_ui/parts";
import { CategoryRows } from "../../services/Categories";
import { TypeList } from "./TypeList";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.lists") };
}

export default async function ListsPage() {
  await requirePermission("clinic.manage");
  const [t, settings, { categories }] = await Promise.all([getTranslations(), readClinicSettings(), listServices()]);
  return (
    <>
      <Panel title={t("clinic.category.title")}>
        <div className="px-5 pt-1 pb-5"><p className="mb-3 text-sm">{t("clinic.category.hint")}</p><CategoryRows categories={categories} /></div>
      </Panel>
      <TypeList settings={settings} />
    </>
  );
}
