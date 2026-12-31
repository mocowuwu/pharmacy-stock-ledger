import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { formatMinutes } from "@/lib/attendance/summary";
import { attendanceLinks, attendancePeriod } from "@/lib/dal/attendance";
import { today } from "@/lib/format/date";
import { Panel } from "../../../../_ui/parts";
import { column, outline } from "../../../../_ui/styles";
import { EmployeeHead } from "../Head";
import { loadEmployee } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.employee.tab.attendance") };
}

/** What the phone app says about this person. The record itself lives under Attendance. */
export default async function EmployeeAttendancePage({ params }: PageProps<"/clinic/employees/[id]/attendance">) {
  const data = await loadEmployee(params);
  if (!data.employee) notFound();
  if (!data.mayAttendance) redirect(`/clinic/employees/${data.id}`);
  const t = await getTranslations();
  const day = today();
  const [links, rows] = await Promise.all([attendanceLinks(), attendancePeriod(`${day.slice(0, 8)}01`, day)]);
  const mine = links.filter((l) => l.employeeId === data.id).map((l) => ({ id: l.userId, row: rows.find((r) => r.userId === l.userId) }));
  return (
    <>
      <EmployeeHead data={data} />
      <div className={column}>
        <Panel title={t("clinic.employee.attendance.link")}>
          {mine.length === 0 && <p className="px-5 pb-4 text-sm text-muted">{t("clinic.employee.attendance.none")}</p>}
          {mine.map(({ id, row }) => (
            <div key={id} className="flex flex-wrap items-center justify-between gap-3 px-5 pb-4">
              <p className="text-sm">
                <span className="block font-medium">{row?.fullName ?? data.employee!.displayName}</span>
                {row && t("clinic.employee.attendance.month", {
                  days: row.daysWorked, hours: formatMinutes(row.totals.workedMinutes), pending: formatMinutes(row.totals.overtime.pending),
                })}
              </p>
              <Link href={`/clinic/attendance/people/${id}`} className={outline}>{t("clinic.employee.attendance.open")}</Link>
            </div>
          ))}
        </Panel>
      </div>
    </>
  );
}
