import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { calendarSettings } from "@/lib/dal/clinic/calendar";
import { requirePermission } from "@/lib/dal/session";
import { formatDateTime } from "@/lib/format/date";
import { CalendarForm } from "./CalendarForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.calendar") };
}

export default async function CalendarPage() {
  await requirePermission("settings.manage");
  const { lastRunAt, ...settings } = await calendarSettings();
  return <CalendarForm initial={settings} lastRun={lastRunAt ? formatDateTime(lastRunAt, (await getLocale()) === "en" ? "en" : "id") : null} />;
}
