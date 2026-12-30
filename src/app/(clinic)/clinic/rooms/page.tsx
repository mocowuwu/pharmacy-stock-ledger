import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { listBranches, listResources } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { Icon } from "../../_ui/icons";
import { FilterSelect, Records } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.resources") };
}

export default async function RoomsPage({ searchParams }: PageProps<"/clinic/rooms">) {
  await requirePermission("clinic.manage");
  const t = await getTranslations();
  const query = await searchParams;
  const [rooms, places] = await Promise.all([listResources(), listBranches()]);
  const categories = [...new Set(rooms.map((r) => r.category).filter((c): c is string => c != null))];
  const archived = query.show === "archived";
  const rows = rooms.filter((r) => (r.archivedAt != null) === archived && (!query.category || r.category === query.category));
  return (
    <>
      <TitleBar title={t("clinic.nav.resources")}>
        <Link href="/clinic/rooms/new" className={create}><Icon name="plus" size={18} /> {t("clinic.room.new")}</Link>
        {categories.length > 0 && <FilterSelect name="category" label={t("clinic.room.category")} options={[{ value: "", label: t("clinic.service.everyCategory") }, ...categories.map((c) => ({ value: c, label: c }))]} />}
        <FilterSelect name="show" label={t("common.status")} options={[{ value: "", label: t("clinic.catalogue.active") }, { value: "archived", label: t("clinic.catalogue.archived") }]} />
      </TitleBar>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("common.name") }, { label: t("clinic.room.kindLabel") }, { label: t("clinic.room.category") }, ...(places.length ? [{ label: t("clinic.branch.one") }] : []), { label: t("clinic.nav.services") }, { label: t("clinic.room.available") }]}
          rows={rows.map((r) => ({
            key: r.id, href: `/clinic/rooms/${r.id}`,
            cells: [
              r.name, t(`clinic.room.kind.${r.kind}`), r.category ?? "", ...(places.length ? [places.find((b) => b.id === r.branchId)?.name ?? t("clinic.branch.any")] : []),
              r.services.length > 0 ? r.services.join(", ") : t("clinic.room.anyService"), t(r.hours ? "clinic.room.limited" : "clinic.promotion.always"),
            ],
          }))}
          empty={t(archived ? "clinic.catalogue.noArchived" : rooms.length ? "clinic.checkout.noMatch" : "clinic.room.none")}
        />
      </div>
    </>
  );
}
