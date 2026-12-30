import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { inputBase } from "@/components/ui";
import { PrintButton } from "@/components/PrintButton";
import { addDay, clockIn, localDay } from "@/lib/attendance/schedule";
import { TICKET_STATUSES, type TicketStatus } from "@/lib/clinic/enums";
import { bookingChoices, listAppointments } from "@/lib/dal/clinic/book";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { pharmacyTimezone, today as todayIn } from "@/lib/format/date";
import { dayParam } from "../../_ui/day";
import { outline, Panel, StatusTag } from "../../_ui/parts";
import { longDay } from "../../_ui/time";
import { BookTabs } from "../_book/BookTabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.tab.list") };
}

export default async function AppointmentListPage({ searchParams }: PageProps<"/clinic/list">) {
  const session = await requirePermission("clinic.view");
  await getSettings();
  const t = await getTranslations();
  const locale = await getLocale();
  const zone = pharmacyTimezone();
  const query = await searchParams;
  const from = dayParam(query.from, todayIn());
  const to = dayParam(query.to, addDay(from, 6));
  const status = TICKET_STATUSES.includes(query.status as TicketStatus) ? (query.status as TicketStatus) : null;
  const { employees } = await bookingChoices();
  const employeeId = employees.some((e) => e.id === query.employee) ? String(query.employee) : "";
  const rows = await listAppointments({ from, to, status: status ? [status] : undefined, employeeId: employeeId || undefined });
  const days = [...new Set(rows.map((r) => localDay(r.startsAt!, zone)))];

  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 12mm; } }"}</style>
      <BookTabs grant={session.grant} />
      <div className="mx-auto w-full max-w-6xl p-3 sm:p-5">
        <form className="mb-4 flex flex-wrap items-end gap-2.5 print:hidden">
          <label className="flex flex-col gap-1 text-xs font-medium text-muted">{t("clinic.book.from")}<input type="date" name="from" defaultValue={from} className={inputBase} /></label>
          <label className="flex flex-col gap-1 text-xs font-medium text-muted">{t("clinic.book.to")}<input type="date" name="to" defaultValue={to} className={inputBase} /></label>
          <label className="flex flex-col gap-1 text-xs font-medium text-muted">
            {t("common.status")}
            <select name="status" defaultValue={status ?? ""} className={inputBase}>
              <option value="">{t("clinic.list.all")}</option>
              {TICKET_STATUSES.map((s) => <option key={s} value={s}>{t(`clinic.status.${s}`)}</option>)}
            </select>
          </label>
          {employees.length > 1 && (
            <label className="flex flex-col gap-1 text-xs font-medium text-muted">
              {t("clinic.book.which")}
              <select name="employee" defaultValue={employeeId} className={inputBase}>
                <option value="">{t("clinic.book.allEmployees")}</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </label>
          )}
          <button className={outline}>{t("clinic.list.show")}</button>
          <div className="ml-auto"><PrintButton label={t("clinic.book.print")} /></div>
        </form>
        {rows.length === 0 && <Panel><p className="p-8 text-center text-muted">{t("clinic.list.empty")}</p></Panel>}
        <div className="flex flex-col gap-4">
          {days.map((day) => (
            <Panel key={day} title={<Link href={`/clinic?day=${day}`} className="hover:text-accent">{longDay(day, locale)}</Link>}>
              <ul className="divide-y divide-rule">
                {rows.filter((r) => localDay(r.startsAt!, zone) === day).map((r) => (
                  <li key={r.id} className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm break-inside-avoid">
                    <span className="tabular font-semibold">{clockIn(r.startsAt!, zone)}</span>
                    <span className="min-w-0">
                      <span className="font-medium">{r.clientName ?? t("clinic.book.walkIn")}</span>
                      {r.phone && <span className="tabular block text-muted sm:ml-2 sm:inline">{r.phone}</span>}
                      <span className="block text-muted">{[r.services, r.employees].filter(Boolean).join(" · ")}</span>
                      {r.notes && <span className="block">{r.notes}</span>}
                    </span>
                    <StatusTag status={r.status} />
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
        </div>
        {rows.length >= 300 && <p className="mt-3 text-sm text-muted">{t("clinic.list.capped", { n: 300 })}</p>}
      </div>
    </>
  );
}
