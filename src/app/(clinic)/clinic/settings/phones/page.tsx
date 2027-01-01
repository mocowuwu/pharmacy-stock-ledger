import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { clinicChoices } from "@/lib/dal/branches";
import { listDevices } from "@/lib/dal/offline";
import { requirePermission } from "@/lib/dal/session";
import { formatDateTime } from "@/lib/format/date";
import { serverAddress } from "@/lib/server-address";
import { APP_VERSION } from "@/lib/app-download";
import { CopyLine } from "../../../_ui/CopyLine";
import { Records } from "../../../_ui/lists";
import { Panel, Tag } from "../../../_ui/parts";
import { outline } from "../../../_ui/styles";
import { MovePhone } from "./MovePhone";
import { RevokePhone } from "./RevokePhone";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.phones") };
}

/** The phones that run the Android app, and how to put it on another one. */
export default async function PhonesPage() {
  await requirePermission("users.manage");
  const [t, locale] = [await getTranslations(), (await getLocale()) as "id" | "en"];
  const [list, address, { clinics }] = [await listDevices(), serverAddress(await headers()), await clinicChoices()];
  return (
    <>
      <Panel title={t("clinic.settings.item.phones")}>
        <p className="px-5 pb-2 text-sm">{t("devices.revokeHint")}</p>
        <Records
          columns={[
            { label: t("devices.name") }, { label: t("devices.role") }, ...(clinics.length ? [{ label: t("clinic.branch.one") }] : []), { label: t("devices.lastSeen") }, { label: t("devices.lastSync") }, { label: t("devices.offlineSales"), end: true }, { label: "", end: true },
          ]}
          rows={list.map((d) => ({
            key: d.id, faint: d.revokedAt != null,
            cells: [
              <span key="n">{d.name}<span className="block text-xs text-muted">{d.code}{d.appVersion ? ` · v${d.appVersion}` : ""}</span></span>,
              t(`devices.roles.${d.role}`), ...(clinics.length ? [<MovePhone key="c" id={d.id} name={d.name} at={d.branchId} clinics={clinics} fixed={d.revokedAt != null} />] : []), formatDateTime(d.lastSeenAt, locale), d.lastSyncAt ? formatDateTime(d.lastSyncAt, locale) : "–", <span key="o" className="tabular">{d.offlineSales}</span>,
              d.revokedAt ? <Tag key="r" tone="critical">{t("devices.revokedChip")}</Tag> : <RevokePhone key="r" id={d.id} name={d.name} />,
            ],
          }))}
          empty={<>{t("devices.empty")} {t("devices.emptyHint")}</>}
        />
      </Panel>
      <Panel title={t("androidApp.title")} actions={<a href="/settings/app/download" download className={outline}>{t("androidApp.download")}</a>}>
        <div className="flex flex-col gap-3 px-5 pb-5 text-sm">
          <p className="text-muted">{t("androidApp.version", { version: APP_VERSION })}</p>
          <ol className="flex list-decimal flex-col gap-2.5 pl-5">
            {(["1", "2", "3", "4", "5"] as const).map((n) => (
              <li key={n}>{t(`androidApp.steps.${n}`)}{n === "3" && <span className="mt-1.5 block max-w-md"><CopyLine label={t("androidApp.steps.3")} value={address} /></span>}</li>
            ))}
          </ol>
          <p><b>{t("androidApp.rolesTitle")}</b> {t("androidApp.roles")}</p>
          <p className="text-muted">{t("androidApp.offline")} {t("androidApp.updates")}</p>
        </div>
      </Panel>
    </>
  );
}
