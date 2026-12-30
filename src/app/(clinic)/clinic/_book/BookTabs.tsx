import { getTranslations } from "next-intl/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { tickets } from "@/db/schema";
import { can, type Grant } from "@/lib/auth/permissions";
import { TitleBar } from "../../_ui/parts";

/** The Appointment Book's four tabs, as far as this account may open them. */
export async function BookTabs({ grant }: { grant: Grant }) {
  const t = await getTranslations();
  const requests = can(grant, "clinic.requests");
  const waiting = requests ? await (await getDb()).$count(tickets, eq(tickets.status, "requested")) : 0;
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
