import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listAccess } from "@/lib/dal/clinic/staff";
import { requirePermission } from "@/lib/dal/session";
import { RecordBar } from "../../../../_ui/parts";
import { column } from "../../../../_ui/styles";
import { LevelForm } from "./LevelForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.level.level") };
}

export default async function LevelPage({ params }: PageProps<"/clinic/employees/access/[id]">) {
  await requirePermission("users.manage");
  const { id } = await params;
  const [t, { levels, people, starts }] = await Promise.all([getTranslations(), listAccess()]);
  const level = levels.find((l) => l.id === id) ?? null;
  if (!level && id !== "new") notFound();
  return (
    <>
      <RecordBar over={level ? t("clinic.level.edit") : undefined} title={level?.name ?? t("clinic.level.new")} close="/clinic/employees/access" />
      <div className={column}>
        <LevelForm
          level={level && { id: level.id, name: level.name, permissions: level.permissions }} used={people.filter((p) => p.levelId === id).length}
          starts={[...starts.map((s) => ({ ...s, name: t(`clinic.level.start.${s.key}`) })), ...levels.filter((l) => l.id !== id).map((l) => ({ key: l.id, name: l.name, permissions: l.permissions }))]}
        />
      </div>
    </>
  );
}
