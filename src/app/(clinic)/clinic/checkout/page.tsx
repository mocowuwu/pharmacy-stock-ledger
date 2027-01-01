import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { clockIn, localDay } from "@/lib/attendance/schedule";
import { can } from "@/lib/auth/permissions";
import { openTickets } from "@/lib/dal/clinic/checkout";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { pharmacyTimezone, today as todayIn } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { dayParam } from "../../_ui/day";
import { TitleBar } from "../../_ui/parts";
import { plain } from "../../_ui/styles";
import { NewTransaction } from "./NewTransaction";
import { SelectAppointment } from "./SelectAppointment";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.checkout") };
}

export default async function CheckoutPage({ searchParams }: PageProps<"/clinic/checkout">) {
  const session = await requirePermission("clinic.checkout");
  await getSettings();
  const t = await getTranslations();
  const query = await searchParams;
  const today = todayIn();
  const day = dayParam(query.day, today);
  const zone = pharmacyTimezone();
  const select = typeof query.select === "string" && isUuid(query.select) ? query.select : null;
  const text = typeof query.q === "string" ? query.q : "";
  const rows = (await openTickets({ day, query: text, also: select })).map(({ startsAt, endsAt, createdAt, ...r }) => {
    const at = startsAt ?? createdAt;
    return { ...r, day: localDay(at, zone), from: clockIn(at, zone), to: endsAt ? clockIn(endsAt, zone) : null };
  });
  return (
    <>
      <TitleBar title={t("clinic.nav.checkout")} actions={<Link prefetch={false} className={plain} href="/clinic/tickets">{t("clinic.checkout.allClosed")}</Link>}>
        <NewTransaction canAdd={can(session.grant, "clinic.clients")} asked={query.new === "1"} />
      </TitleBar>
      <SelectAppointment key={select} rows={rows} day={day} today={today} searching={text !== ""} selected={select} />
    </>
  );
}
