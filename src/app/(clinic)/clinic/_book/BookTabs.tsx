import { getTranslations } from "next-intl/server";
import { can, type Grant } from "@/lib/auth/permissions";
import { newestRequest } from "@/lib/dal/clinic/book";
import { TitleBar } from "../../_ui/parts";

/** The Appointment Book's four tabs, as far as this account may open them. */
export async function BookTabs({ grant }: { grant: Grant }) {
  const t = await getTranslations();
  const requests = can(grant, "clinic.requests");
  const waiting = requests ? (await newestRequest()).count : 0;
  return (
    <TitleBar
      title={t("clinic.tab.book")}
      tabs={[
        { href: "/clinic", label: t("clinic.tab.calendar") },
        { href: "/clinic/list", label: t("clinic.tab.list") },
        ...(requests ? [{ href: "/clinic/requests", label: t("clinic.nav.requests"), badge: waiting }] : []),
        ...(can(grant, "clinic.manage") ? [{ href: "/clinic/settings", label: t("clinic.nav.settings") }] : []),
      ]}
    />
  );
}
