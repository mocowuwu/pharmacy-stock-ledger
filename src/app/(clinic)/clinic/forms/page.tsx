import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listForms, listServices } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { ArchiveButton } from "../../_ui/ArchiveButton";
import { Panel, pill, plain, TitleBar } from "../../_ui/parts";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.forms") };
}

export default async function FormsPage() {
  const session = await requirePermission("clinic.view");
  const manage = can(session.grant, "clinic.manage");
  const t = await getTranslations();
  const [forms, { services }] = await Promise.all([listForms(), listServices()]);
  return (
    <>
      <TitleBar title={t("clinic.nav.forms")} actions={manage ? <Link href="/clinic/forms/new" className={pill}>{t("clinic.builder.new")}</Link> : undefined} />
      <div className="mx-auto w-full max-w-4xl p-3 sm:p-5">
        <p className="mb-3 text-sm text-muted">{t("clinic.builder.intro")}</p>
        <Panel className="overflow-hidden">
          <ul className="divide-y divide-rule">
            {forms.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 border-l-4 px-4 py-3 text-sm" style={{ borderLeftColor: f.color }}>
                <span className="min-w-0 flex-1 basis-60">
                  <span className="block font-semibold">{f.name}</span>
                  <span className="block text-muted">
                    {t(`clinic.builder.requirement.${f.requirement}`, { n: f.expiresMonths ?? 0 })}
                    {f.requirement !== "none" && ` · ${f.serviceIds.map((id) => services.find((s) => s.id === id)?.name).filter(Boolean).join(", ")}`}
                  </span>
                </span>
                {manage && <span className="flex"><Link href={`/clinic/forms/${f.id}`} className={plain}>{t("common.edit")}</Link><ArchiveButton kind="form" id={f.id} archived={false} /></span>}
              </li>
            ))}
            {forms.length === 0 && <li className="p-8 text-center text-muted">{t("clinic.form.none")}</li>}
          </ul>
        </Panel>
      </div>
    </>
  );
}
