import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { attendancePeriod, reviewCount } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { resolveRange } from "@/lib/reports/catalogue";
import { Card, Chip, EmptyState, PageHeader, Th } from "@/components/ui";
import { PrintLetterhead, RangePicker, ReportActions } from "../../reports/RangePicker";
import { AttendanceNav, Hours } from "../parts";

/**
 * A period added up per person: days worked and missed, lateness, hours and
 * overtime. A table on paper and on a wide screen, cards on a phone.
 */
export default async function AttendanceReportPage({ searchParams }: PageProps<"/attendance/report">) {
  const session = await requirePermission("attendance.view");
  const settings = await getSettings();
  const t = await getTranslations();
  const query = await searchParams;
  const range = resolveRange({
    preset: typeof query.preset === "string" ? query.preset : "month",
    from: typeof query.from === "string" ? query.from : undefined,
    to: typeof query.to === "string" ? query.to : undefined,
  });
  const locale = session.user.locale;
  const [rows, waiting] = await Promise.all([
    attendancePeriod(range.from, range.to),
    can(session.grant, "attendance.approve") ? reviewCount() : Promise.resolve(0),
  ]);
  const period = `${formatDate(range.from, locale)} — ${formatDate(range.to, locale)}`;

  return (
    <>
      <style>{`@media print { @page { size: A4 landscape; margin: 12mm 11mm; } body { font-size: 10pt !important; } }`}</style>
      <PrintLetterhead
        business={settings.businessName || t("app.name")}
        address={settings.businessAddress}
        title={t("attendance.report.title")}
        period={period}
        printedBy={t("reports.printedBy", { name: session.user.fullName, when: formatDateTime(new Date(), locale) })}
      />
      <div className="print:hidden">
        <PageHeader
          title={t("attendance.report.title")}
          subtitle={period}
          actions={<ReportActions basePath="/attendance/report" from={range.from} to={range.to} preset={range.preset} />}
        />
        <AttendanceNav grant={session.grant} current="report" waiting={waiting} />
        <RangePicker basePath="/attendance/report" preset={range.preset} from={range.from} to={range.to} />
      </div>

      {rows.length === 0 ? (
        <EmptyState title={t("attendance.people.empty")} body={t("attendance.people.emptyBody")} />
      ) : (
        <div className="@container mt-6">
          <ul className="flex flex-col gap-3 @4xl:hidden print:hidden">
            {rows.map((r) => (
              <li key={r.userId}>
                <Link href={`/attendance/people/${r.userId}`}>
                  <Card className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">{r.fullName}</p>
                        <p className="text-sm text-faint">{r.clinicName}</p>
                      </div>
                      <span className="text-lg font-semibold">
                        <Hours minutes={r.totals.workedMinutes} />
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <Chip>{t("attendance.report.daysChip", { worked: r.daysWorked, scheduled: r.daysScheduled })}</Chip>
                      {r.daysAbsent > 0 && <Chip tone="critical">{t("attendance.report.absentChip", { count: r.daysAbsent })}</Chip>}
                      {r.totals.lateCount > 0 && <Chip tone="warning">{t("attendance.report.lateChip", { count: r.totals.lateCount })}</Chip>}
                      {r.totals.overtime.approved > 0 && (
                        <Chip tone="accent">
                          {t("attendance.overtimeApproved")} <Hours minutes={r.totals.overtime.approved} />
                        </Chip>
                      )}
                      {r.totals.overtime.pending > 0 && (
                        <Chip tone="warning">
                          {t("attendance.people.overtimePending")} <Hours minutes={r.totals.overtime.pending} />
                        </Chip>
                      )}
                    </div>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-2xl border border-rule bg-surface @4xl:block print:block">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <Th>{t("attendance.export.clinic")}</Th>
                  <Th>{t("attendance.export.name")}</Th>
                  <Th className="text-right">{t("attendance.report.days")}</Th>
                  <Th className="text-right">{t("attendance.export.daysAbsent")}</Th>
                  <Th className="text-right">{t("attendance.export.lateDays")}</Th>
                  <Th className="text-right">{t("attendance.people.regular")}</Th>
                  <Th className="text-right">{t("attendance.overtimeApproved")}</Th>
                  <Th className="text-right">{t("attendance.people.overtimePending")}</Th>
                  <Th className="text-right">{t("attendance.worked")}</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.userId} className="border-b border-rule last:border-0">
                    <td className="px-3 py-2.5 text-muted">{r.clinicName}</td>
                    <td className="px-3 py-2.5">
                      <Link href={`/attendance/people/${r.userId}`} className="hover:text-accent">
                        {r.fullName}
                      </Link>
                    </td>
                    <td className="tabular px-3 py-2.5 text-right">
                      {r.daysWorked}/{r.daysScheduled}
                    </td>
                    <td className="tabular px-3 py-2.5 text-right">{r.daysAbsent}</td>
                    <td className="tabular px-3 py-2.5 text-right">{r.totals.lateCount}</td>
                    <td className="px-3 py-2.5 text-right"><Hours minutes={r.totals.regularMinutes} /></td>
                    <td className="px-3 py-2.5 text-right"><Hours minutes={r.totals.overtime.approved} /></td>
                    <td className="px-3 py-2.5 text-right"><Hours minutes={r.totals.overtime.pending} /></td>
                    <td className="px-3 py-2.5 text-right font-semibold"><Hours minutes={r.totals.workedMinutes} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-faint">{t("attendance.export.note")}</p>
        </div>
      )}
    </>
  );
}
