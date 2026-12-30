import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { clockIn, localDay } from "@/lib/attendance/schedule";
import { listAppointments } from "@/lib/dal/clinic/book";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime, pharmacyTimezone } from "@/lib/format/date";
import { Panel } from "../../_ui/parts";
import { longDay } from "../../_ui/time";
import { BookTabs } from "../_book/BookTabs";
import { Decide } from "./Decide";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.requests") };
}

export default async function RequestsPage() {
  const session = await requirePermission("clinic.requests");
  await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const zone = pharmacyTimezone();
  const rows = await listAppointments({ status: ["requested"] });
  return (
    <>
      <BookTabs grant={session.grant} />
      <div className="mx-auto w-full max-w-4xl p-3 sm:p-5">
        <p className="mb-3 text-sm text-muted">{t("clinic.request.intro")}</p>
        {rows.length === 0 ? (
          <Panel><p className="p-8 text-center text-muted">{t("clinic.request.empty")}</p></Panel>
        ) : (
          <ul className="flex flex-col gap-3">
            {rows.map((r) => {
              const day = localDay(r.startsAt!, zone);
              return (
                <li key={r.id}>
                  <Panel className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 text-sm">
                        <p className="text-base font-semibold">{r.clientName}</p>
                        <p className="tabular text-muted">{r.phone}</p>
                        <p className="mt-1.5 font-medium">{longDay(day, locale)}, {clockIn(r.startsAt!, zone)}</p>
                        <p>{[r.services, r.employees].filter(Boolean).join(" · ")}</p>
                        {r.notes && <p className="mt-1.5 rounded-md bg-surface-2 px-3 py-2 whitespace-pre-wrap">{r.notes}</p>}
                        <p className="mt-1.5 text-xs text-faint">{t("clinic.request.sent", { when: formatDateTime(r.createdAt, locale) })}</p>
                      </div>
                      <Decide ticketId={r.id} day={day} />
                    </div>
                  </Panel>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
