import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { addDay, clockIn, localDay } from "@/lib/attendance/schedule";
import { TICKET_STATUSES, type TicketStatus } from "@/lib/clinic/enums";
import { bookingChoices, listAppointments, listTimeBlocks } from "@/lib/dal/clinic/book";
import { can } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { pharmacyTimezone, today as todayIn } from "@/lib/format/date";
import { dayParam } from "../../_ui/day";
import { FilterDate, FilterSelect, Records } from "../../_ui/lists";
import { StatusTag, Strip } from "../../_ui/parts";
import { PrintIcon } from "../../_ui/PrintIcon";
import { longDay } from "../../_ui/time";
import { BookTabs } from "../_book/BookTabs";
import { Blocks } from "./Blocks";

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
  const blocks = query.show === "blocks";
  const status = TICKET_STATUSES.includes(query.status as TicketStatus) ? (query.status as TicketStatus) : null;
  const { employees, resources, settings } = await bookingChoices();
  const employeeId = [...employees, ...(blocks ? resources : [])].some((e) => e.id === query.employee) ? String(query.employee) : "";
  const type = settings.appointmentTypes.find((x) => x === query.type) ?? null;
  const reserved = blocks ? await listTimeBlocks({ from, to, owner: employeeId || null }) : [];
  const rows = blocks ? [] : (await listAppointments({ from, to, status: status ? [status] : undefined, employeeId: employeeId || undefined })).filter((r) => !type || r.type === type);
  const days = [...new Set(rows.map((r) => localDay(r.startsAt!, zone)))];

  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 12mm; } }"}</style>
      <BookTabs grant={session.grant} />
      <Strip end={<PrintIcon />}>
        <FilterDate name="from" label={t("clinic.book.from")} usual={from} />
        <span aria-hidden="true">–</span>
        <FilterDate name="to" label={t("clinic.book.to")} usual={to} />
        <FilterSelect name="show" label={t("clinic.list.what")} also={{ status: null, type: null }} options={[{ value: "", label: t("clinic.list.visits") }, { value: "blocks", label: t("clinic.list.blocks") }]} />
        {employees.length > 1 && <FilterSelect name="employee" label={t("clinic.book.which")} options={[{ value: "", label: t("clinic.book.allEmployees") }, ...[...employees, ...(blocks ? resources : [])].map((e) => ({ value: e.id, label: e.name }))]} />}
        {!blocks && <FilterSelect name="status" label={t("common.status")} options={[{ value: "", label: t("clinic.list.allStatuses") }, ...TICKET_STATUSES.map((s) => ({ value: s, label: t(`clinic.status.${s}`) }))]} />}
        {!blocks && settings.appointmentTypes.length > 0 && <FilterSelect name="type" label={t("clinic.book.type")} options={[{ value: "", label: t("clinic.list.allTypes") }, ...settings.appointmentTypes.map((x) => ({ value: x, label: x }))]} />}
      </Strip>
      <div className="w-full p-3 sm:px-6 sm:py-4">
        {blocks && <Blocks rows={reserved} mayRemove={can(session.grant, "clinic.book")} />}
        {!blocks && rows.length === 0 && <p className="p-10 text-center text-sm text-muted italic">{t("clinic.list.empty")}</p>}
        {days.map((day) => (
          <section key={day} className="mb-6 break-inside-avoid-page">
            <h2 className="px-3 pb-1 text-[0.9375rem] text-accent"><Link prefetch={false} href={`/clinic?day=${day}`} className="hover:underline">{longDay(day, locale)}</Link></h2>
            <Records
              columns={[{ label: t("clinic.client.one") }, { label: t("clinic.book.at") }, { label: t("clinic.nav.services") }, { label: t("clinic.book.with") }, { label: t("clinic.client.phone") }, { label: t("common.status") }]}
              empty=""
              rows={rows.filter((r) => localDay(r.startsAt!, zone) === day).map((r) => ({
                key: r.id, href: `/clinic?day=${day}&ticket=${r.id}`,
                cells: [
                  r.clientName ?? t("clinic.book.walkIn"), <span key="t" className="tabular">{clockIn(r.startsAt!, zone)}</span>,
                  <span key="s">{r.services}{r.type && <span className="text-muted"> · {r.type}</span>}{r.notes && <span className="block text-xs text-muted">{r.notes}</span>}</span>,
                  r.employees, <span key="p" className="tabular">{r.phone}</span>, <StatusTag key="st" status={r.status} />,
                ],
              }))}
            />
          </section>
        ))}
        {rows.length >= 300 && <p className="mt-3 text-sm text-muted">{t("clinic.list.capped", { n: 300 })}</p>}
      </div>
    </>
  );
}
