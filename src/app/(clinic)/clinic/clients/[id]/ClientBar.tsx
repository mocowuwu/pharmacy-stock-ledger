import { getTranslations } from "next-intl/server";
import type { ClientProfile } from "@/lib/dal/clinic/clients";
import { RecordBar } from "../../../_ui/parts";

export const PROFILE_TABS = ["overview", "personal", "history", "balance", "prepaids", "forms", "records", "notes", "photos"] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number] | "messages";
const HEALTH: readonly ProfileTab[] = ["records", "photos", "forms"];

/** Somebody's name over their tabs, the same on every one of them. */
export async function ClientBar({ profile, tab }: { profile: ClientProfile; tab: ProfileTab }) {
  const t = await getTranslations();
  const { client, health } = profile;
  const at = `/clinic/clients/${client.id}`;
  return (
    <RecordBar
      over={t("clinic.client.edit")} title={`${client.firstName} ${client.lastName}`} close="/clinic/clients" record={at}
      tabs={PROFILE_TABS.filter((x) => health || !HEALTH.includes(x)).map((x) => ({
        href: x === "overview" ? at : x === "personal" ? `${at}/edit` : `${at}?tab=${x}`, label: t(`clinic.profile.${x}`),
        current: x === tab || (x === "overview" && tab === "messages"),
      }))}
    />
  );
}
