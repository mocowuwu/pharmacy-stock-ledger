import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { listResources } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { ArchiveButton } from "../../_ui/ArchiveButton";
import { Panel, TitleBar } from "../../_ui/parts";
import { RoomButton } from "./RoomButton";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.resources") };
}

export default async function RoomsPage() {
  await requirePermission("clinic.manage");
  const t = await getTranslations();
  const rooms = await listResources();
  return (
    <>
      <TitleBar title={t("clinic.nav.resources")} actions={<RoomButton initial={null} />} />
      <div className="mx-auto w-full max-w-3xl p-3 sm:p-5">
        <p className="mb-3 text-sm text-muted">{t("clinic.room.intro")}</p>
        <Panel>
          <ul className="divide-y divide-rule">
            {rooms.map((r) => (
              <li key={r.id} className={`flex min-h-14 items-center justify-between gap-2 px-4 text-sm ${r.archivedAt ? "text-faint" : ""}`}>
                <span><span className="font-medium">{r.name}</span> <span className="text-muted">· {t(`clinic.room.kind.${r.kind}`)}{r.archivedAt ? ` · ${t("clinic.client.archived")}` : ""}</span></span>
                <span className="flex">{!r.archivedAt && <RoomButton initial={{ id: r.id, name: r.name, kind: r.kind }} />}<ArchiveButton kind="resource" id={r.id} archived={r.archivedAt != null} /></span>
              </li>
            ))}
            {rooms.length === 0 && <li className="p-8 text-center text-muted">{t("clinic.room.none")}</li>}
          </ul>
        </Panel>
      </div>
    </>
  );
}
