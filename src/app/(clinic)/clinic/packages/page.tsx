import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { listServices } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { formatMoney } from "@/lib/format/money";
import { ArchiveButton } from "../../_ui/ArchiveButton";
import { outline, Panel, TitleBar } from "../../_ui/parts";
import { PackageButton } from "./PackageButton";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.packages") };
}

export default async function PackagesPage({ searchParams }: PageProps<"/clinic/packages">) {
  await requirePermission("clinic.manage");
  const t = await getTranslations();
  const archived = (await searchParams).show === "archived";
  const [{ packages }, { services }] = await Promise.all([listServices({ archived }), listServices()]);
  const choices = services.map((s) => ({ id: s.id, name: s.name, price: s.price }));
  return (
    <>
      <TitleBar title={t("clinic.nav.packages")} actions={<PackageButton services={choices} initial={null} />} />
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-3 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 basis-64 text-sm text-muted">{t("clinic.package.intro")}</p>
          <Link className={outline} href={archived ? "/clinic/packages" : "/clinic/packages?show=archived"}>{t(archived ? "clinic.catalogue.showActive" : "clinic.catalogue.showArchived")}</Link>
        </div>
        <Panel>
          <ul className="divide-y divide-rule">
            {packages.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1 basis-56"><span className="block font-semibold">{p.name}</span><span className="block text-muted">{p.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}</span></span>
                <span className="tabular font-semibold">{formatMoney(p.price)}</span>
                <span className="flex items-center">
                  {!archived && <PackageButton services={choices} initial={{ id: p.id, name: p.name, price: p.price, taxable: p.taxable, items: p.items.map(({ serviceId, qty }) => ({ serviceId, qty })) }} />}
                  <ArchiveButton kind="package" id={p.id} archived={archived} />
                </span>
              </li>
            ))}
            {packages.length === 0 && <li className="p-8 text-center text-muted">{t(archived ? "clinic.catalogue.noArchived" : "clinic.package.none")}</li>}
          </ul>
        </Panel>
      </div>
    </>
  );
}
