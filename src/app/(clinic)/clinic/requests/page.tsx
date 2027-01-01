import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { clockIn, localDay } from "@/lib/attendance/schedule";
import { listAppointments } from "@/lib/dal/clinic/book";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime, pharmacyTimezone } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Records, SearchBox } from "../../_ui/lists";
import { Panel, StatusTag } from "../../_ui/parts";
import { column, plain } from "../../_ui/styles";
import { longDay } from "../../_ui/time";
import { BookTabs } from "../_book/BookTabs";
import { Decide } from "./Decide";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.requests") };
}

/** What clients asked for on the booking page, each with its three answers, and everything ever booked there. */
export default async function RequestsPage({ searchParams }: PageProps<"/clinic/requests">) {
  const session = await requirePermission("clinic.requests");
  await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const zone = pharmacyTimezone();
  const { q, ticket } = await searchParams;
  const search = typeof q === "string" ? q.slice(0, 60) : "";
  const [rows, past] = [
    await listAppointments({ status: ["requested"] }),
    await listAppointments({ source: "online", search, newestFirst: true, limit: 50, status: ["scheduled", "checked_in", "closed", "cancelled", "no_show", "rejected", "voided"] }),
  ];
  const mayTake = can(session.grant, "clinic.checkout");
  const when = (at: Date) => `${longDay(localDay(at, zone), locale)}, ${clockIn(at, zone)}`;
  return (
    <>
      <BookTabs grant={session.grant} />
      <div className={column}>
        {rows.length === 0 && <p className="py-8 text-center text-sm text-muted italic">{t("clinic.request.empty")}</p>}
        {rows.map((r) => {
          const facts = [
            [t("clinic.request.time"), when(r.startsAt!)], [t("clinic.nav.services"), r.services], [t("clinic.book.with"), r.employees], [t("clinic.client.phone"), r.phone],
            [t("clinic.client.address"), r.address], [t("clinic.request.deposit"), r.depositRequired > 0 ? formatMoney(r.depositRequired) : null], [t("common.notes"), r.notes],
          ].filter(([, value]) => value);
          return (
            <div key={r.id} id={r.id} className="scroll-mt-20">
              <Panel
                title={r.clientName} className={ticket === r.id ? "border-accent! ring-1 ring-accent" : ""}
                actions={<Link href={`/clinic?day=${localDay(r.startsAt!, zone)}`} className={`${plain} -mr-2`}>{t("clinic.request.seeDay")}</Link>}
              >
                <div className="flex flex-col gap-4 px-5 pt-1 pb-4">
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                    {facts.map(([label, value]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd className="tabular whitespace-pre-wrap">{value}</dd></div>)}
                  </dl>
                  <p className="tabular text-xs text-muted">{t("clinic.request.sent", { when: formatDateTime(r.createdAt, locale) })} · {r.number}</p>
                  <Decide ticketId={r.id} name={r.clientName ?? r.number} deposit={r.depositRequired > 0} mayTake={mayTake} />
                </div>
              </Panel>
            </div>
          );
        })}
      </div>
      <section id="log" className="border-t border-rule">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-strip px-4 py-2 sm:px-6"><h2 className="text-lg">{t("clinic.request.log")}</h2><SearchBox placeholder={t("clinic.request.search")} /></div>
        <div className="sm:px-6">
          <Records find={false}
            columns={[{ label: t("clinic.client.one") }, { label: t("clinic.request.time") }, { label: t("clinic.nav.services") }, { label: t("clinic.client.phone") }, { label: t("clinic.request.number") }, { label: t("common.status") }]}
            rows={past.map((r) => ({
              key: r.id, href: `/clinic?day=${localDay(r.startsAt ?? r.createdAt, zone)}&ticket=${r.id}`,
              cells: [r.clientName, r.startsAt ? when(r.startsAt) : "", r.services, <span key="p" className="tabular">{r.phone}</span>, <span key="n" className="tabular">{r.number}</span>, <StatusTag key="s" status={r.status} />],
            }))}
            empty={t(search ? "clinic.request.noMatch" : "clinic.request.noLog")}
          />
        </div>
      </section>
    </>
  );
}
