import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listServices } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { PackageForm } from "./PackageForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.packages") };
}

export default async function PackagePage({ params }: PageProps<"/clinic/packages/[id]">) {
  await requirePermission("clinic.manage");
  const { id } = await params;
  const [t, active, archived] = await Promise.all([getTranslations(), listServices(), listServices({ archived: true })]);
  const p = [...active.packages, ...archived.packages].find((x) => x.id === id) ?? null;
  if (id !== "new" && !p) notFound();
  const all = [...active.packages, ...archived.packages];
  return (
    <>
      <RecordBar over={p ? t("clinic.package.edit") : undefined} title={p ? p.name : t("clinic.package.new")} close="/clinic/packages" />
      <div className={column}>
        <PackageForm
          services={active.services.map((s) => ({ id: s.id, name: s.name, price: s.price }))} archived={p?.archivedAt != null}
          categories={[...new Set(all.map((x) => x.category).filter((c) => c != null))].sort((a, b) => a.localeCompare(b))}
          initial={p && {
            id: p.id, name: p.name, category: p.category, priceMode: p.priceMode, price: p.price, discountBps: p.discountBps, taxable: p.taxable, autoRedeem: p.autoRedeem,
            items: p.items.map(({ serviceId, qty }) => ({ serviceId, qty })), products: p.products.map(({ itemId, name, price, qty }) => ({ id: itemId, name, price, qty })),
          }}
        />
      </div>
    </>
  );
}
