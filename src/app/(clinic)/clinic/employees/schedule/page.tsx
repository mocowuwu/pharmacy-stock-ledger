import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintButton } from "@/components/PrintButton";
import { addDay } from "@/lib/attendance/schedule";
import { can } from "@/lib/auth/permissions";
import { teamSchedule } from "@/lib/dal/clinic/staff";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { today as todayIn } from "@/lib/format/date";
import { dayParam } from "../../../_ui/day";
import { Icon } from "../../../_ui/icons";
import { TitleBar } from "../../../_ui/parts";
import { iconButton, neutral } from "../../../_ui/styles";
import { mondayOf, shortDay } from "../../../_ui/time";
import { staffTabs } from "../tabs";
import { ClosedDays } from "./ClosedDays";
import { TeamWeek } from "./TeamWeek";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.employee.tab.schedule") };
}

export default async function TeamSchedulePage({ searchParams }: PageProps<"/clinic/employees/schedule">) {
  const session = await requirePermission("clinic.manage");
  const t = await getTranslations();
  const locale = await getLocale();
  await getSettings();
  const today = todayIn();
  const from = mondayOf(dayParam((await searchParams).day, today));
  const { days, people, closed, clinics, here } = await teamSchedule(from, 7);
  const go = (n: number) => `/clinic/employees/schedule?day=${addDay(from, n)}`;
  const span = `${shortDay(days[0], locale)} – ${shortDay(days[6], locale)}`;
  return (
    <>
      <style>{"@media print { @page { size: A4 landscape; margin: 12mm; } }"}</style>
      <TitleBar title={t("clinic.nav.employees")} tabs={staffTabs(t, { manage: true, access: can(session.grant, "users.manage") })} actions={<PrintButton label={t("reports.print")} />}>
        <Link href="/clinic/employees/schedule" className={neutral}>{t("clinic.book.today")}</Link>
        <span className="flex items-center">
          <Link href={go(-7)} aria-label={t("clinic.book.previous")} className={iconButton}><Icon name="left" /></Link>
          <Link href={go(7)} aria-label={t("clinic.book.next")} className={iconButton}><Icon name="right" /></Link>
        </span>
        <h2 className="text-lg">{span}</h2>
      </TitleBar>
      <h1 className="mb-3 hidden text-lg print:block">{span}</h1>
      <TeamWeek days={days.map((day) => ({ day, label: shortDay(day, locale) }))} people={people} closed={closed.map((c) => c.day)} today={today} places={clinics} here={here} />
      <div className="p-3 sm:px-6 sm:pt-6 print:hidden"><ClosedDays days={closed} today={today} several={clinics.length > 1} /></div>
    </>
  );
}
