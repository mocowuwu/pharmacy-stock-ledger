import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listAccess } from "@/lib/dal/clinic/staff";
import { requirePermission } from "@/lib/dal/session";
import { Icon } from "../../../_ui/icons";
import { Records } from "../../../_ui/lists";
import { Panel, TitleBar } from "../../../_ui/parts";
import { create } from "../../../_ui/styles";
import { staffTabs } from "../tabs";
import { PersonLevel } from "./PersonLevel";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.level.levels") };
}

export default async function AccessPage() {
  const session = await requirePermission("users.manage");
  const [t, { levels, people }] = await Promise.all([getTranslations(), listAccess()]);
  return (
    <>
      <TitleBar title={t("clinic.nav.employees")} tabs={staffTabs(t, { manage: can(session.grant, "clinic.manage"), access: true })}>
        <Link href="/clinic/employees/access/new" className={create}><Icon name="plus" size={18} /> {t("clinic.level.new")}</Link>
        <span className="text-sm text-muted">{t("clinic.level.hint")}</span>
      </TitleBar>
      <div className="flex flex-col gap-5 sm:px-6">
        <Records
          columns={[{ label: t("clinic.level.level") }, { label: t("clinic.nav.employees") }, { label: t("users.permissions"), end: true }]}
          rows={levels.map((l) => ({
            key: l.id, href: `/clinic/employees/access/${l.id}`,
            cells: [l.name, people.filter((p) => p.levelId === l.id).map((p) => p.name).join(", ") || t("clinic.level.nobody"), t("clinic.level.count", { count: l.permissions.length })],
          }))}
          empty={t("clinic.level.none")}
        />
        <Panel title={t("clinic.level.who")} className="mb-6 max-sm:mx-3">
          <Records
            columns={[{ label: t("common.name") }, { label: t("users.username") }, { label: t("clinic.level.level") }]}
            rows={people.map((p) => ({
              key: p.id, href: `/clinic/employees/${p.id}/account`,
              cells: [p.name, `@${p.username}`, p.isOwner ? <span key="l" className="text-muted">{t("clinic.level.owner")}</span> : <PersonLevel key="l" person={{ id: p.id, name: p.name, levelId: p.levelId }} levels={levels.map(({ id, name }) => ({ id, name }))} />],
            }))}
            empty=""
          />
        </Panel>
      </div>
    </>
  );
}
