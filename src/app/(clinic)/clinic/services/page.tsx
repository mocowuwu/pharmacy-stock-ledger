import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { listServices } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { formatMoney } from "@/lib/format/money";
import { ArchiveButton } from "../../_ui/ArchiveButton";
import { outline, Panel, pill, TitleBar } from "../../_ui/parts";
import { Categories } from "./Categories";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.services") };
}

export default async function ServicesPage({ searchParams }: PageProps<"/clinic/services">) {
  await requirePermission("clinic.manage");
  const t = await getTranslations();
  const archived = (await searchParams).show === "archived";
  const { categories, services } = await listServices({ archived });
  const groups = categories.map((c) => ({ ...c, services: services.filter((s) => s.categoryId === c.id) }))
    .filter((c) => c.services.length > 0 || !archived);
  return (
    <>
      <TitleBar title={t("clinic.nav.services")} actions={<><Categories categories={categories} /><Link href="/clinic/services/new" className={pill}>{t("clinic.service.new")}</Link></>} />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-3 sm:p-5">
        <div className="flex justify-end"><Link className={outline} href={archived ? "/clinic/services" : "/clinic/services?show=archived"}>{t(archived ? "clinic.catalogue.showActive" : "clinic.catalogue.showArchived")}</Link></div>
        {services.length === 0 && <Panel className="p-8 text-center text-muted">{t(archived ? "clinic.catalogue.noArchived" : "clinic.service.none")}</Panel>}
        {groups.filter((g) => g.services.length > 0).map((g) => (
          <Panel key={g.id} className="overflow-hidden">
            <h2 className="flex min-h-11 items-center gap-2.5 border-b border-rule px-4 font-semibold"><span aria-hidden="true" className="h-4 w-4 rounded-sm" style={{ background: g.color }} />{g.name}</h2>
            <ul className="divide-y divide-rule">
              {g.services.map((s) => (
                <li key={s.id} className="flex items-center gap-2 pr-2 hover:bg-accent-soft">
                  <Link href={`/clinic/services/${s.id}`} className="flex min-h-14 min-w-0 flex-1 items-center justify-between gap-3 py-2 pl-4 text-sm">
                    <span className="min-w-0">
                      <span className="block font-medium">{s.name}</span>
                      <span className="block text-muted">{[s.code, t("clinic.minutes", { n: s.durationMinutes }), s.onlineBookable ? t("clinic.service.online") : null].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="tabular shrink-0 font-semibold">{formatMoney(s.price)}</span>
                  </Link>
                  <ArchiveButton kind="service" id={s.id} archived={archived} />
                </li>
              ))}
            </ul>
          </Panel>
        ))}
      </div>
    </>
  );
}
