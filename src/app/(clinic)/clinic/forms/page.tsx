import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listForms, listServices } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { ArchiveButton } from "../../_ui/ArchiveButton";
import { Icon } from "../../_ui/icons";
import { Records, SearchBox } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { formTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.forms") };
}

export default async function FormsPage({ searchParams }: PageProps<"/clinic/forms">) {
  const session = await requirePermission("clinic.view");
  const manage = can(session.grant, "clinic.manage");
  const text = String((await searchParams).q ?? "").trim().toLowerCase();
  const t = await getTranslations();
  const [forms, { services }] = await Promise.all([listForms({ drafts: manage }), listServices()]);
  return (
    <>
      <TitleBar title={t("clinic.nav.forms")} tabs={formTabs(t, can(session.grant, "clinic.records"))}>
        {manage && <Link href="/clinic/forms/new" className={create}><Icon name="plus" size={18} /> {t("clinic.builder.new")}</Link>}
        <SearchBox placeholder={t("clinic.form.search")} />
      </TitleBar>
      <div className="sm:px-6">
        <Records find={false}
          columns={[{ label: t("clinic.builder.name") }, { label: t("clinic.form.asked") }, { label: t("clinic.nav.services") }, { label: t("common.status") }, ...(manage ? [{ label: "", end: true }] : [])]}
          rows={forms.filter((f) => f.name.toLowerCase().includes(text)).map((f) => ({
            key: f.id, href: manage ? `/clinic/forms/${f.id}` : undefined,
            lead: <span aria-hidden="true" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-white" style={{ background: f.color }}><Icon name="forms" size={18} /></span>,
            cells: [
              f.name, t(`clinic.builder.requirement.${f.requirement}`, { n: f.expiresMonths ?? 0 }),
              f.requirement === "none" ? "" : f.serviceIds.map((id) => services.find((s) => s.id === id)?.name).filter(Boolean).join(", "),
              t(f.draft ? "clinic.builder.draft" : "clinic.form.inUse"), ...(manage ? [<ArchiveButton key="a" kind="form" id={f.id} archived={false} />] : []),
            ],
          }))}
          empty={text ? t("clinic.checkout.noMatch") : t("clinic.form.none")}
        />
      </div>
    </>
  );
}
