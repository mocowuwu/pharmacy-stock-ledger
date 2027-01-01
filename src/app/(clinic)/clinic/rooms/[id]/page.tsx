import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listResources } from "@/lib/dal/clinic/catalogue";
import { clinicChoices } from "@/lib/dal/branches";
import { requirePermission } from "@/lib/dal/session";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { RoomForm } from "./RoomForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.resources") };
}

export default async function RoomPage({ params }: PageProps<"/clinic/rooms/[id]">) {
  await requirePermission("clinic.manage");
  const { id } = await params;
  const [t, rooms, places] = await Promise.all([getTranslations(), listResources({ anywhere: true }), clinicChoices()]);
  const r = rooms.find((x) => x.id === id) ?? null;
  if (id !== "new" && !r) notFound();
  return (
    <>
      <RecordBar over={r ? t("clinic.room.edit") : undefined} title={r ? r.name : t("clinic.room.new")} close="/clinic/rooms" />
      <div className={column}>
        <RoomForm
          initial={r && { id: r.id, name: r.name, kind: r.kind, category: r.category, hours: r.hours, sortOrder: r.sortOrder, branchId: r.branchId }} archived={r?.archivedAt != null}
          categories={[...new Set(rooms.map((x) => x.category).filter((c): c is string => c != null))]} branches={places.clinics} here={places.open}
        />
      </div>
    </>
  );
}
