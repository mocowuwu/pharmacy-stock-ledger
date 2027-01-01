import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { today } from "@/lib/format/date";
import { column } from "../../../../_ui/styles";
import { EmployeeHead } from "../Head";
import { loadEmployee } from "../load";
import { ShiftDays, WeekForm } from "./Schedule";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.employee.tab.schedule") };
}

export default async function EmployeeSchedulePage({ params }: PageProps<"/clinic/employees/[id]/schedule">) {
  const data = await loadEmployee(params);
  if (!data.employee) notFound();
  const { id, week, days, home } = data;
  const places = data.branches.length > 1 ? data.branches : [];
  return (
    <>
      <EmployeeHead data={data} />
      <div className={column}>
        <ShiftDays userId={id} name={data.employee.displayName} today={today()} days={days.map((d) => ({ day: d.day, start: d.startMinute, end: d.endMinute, breakStart: d.breakStart, breakEnd: d.breakEnd, branchId: d.branchId, reason: d.reason }))} places={places} home={home} />
        <WeekForm userId={id} places={places} home={home} initial={week.map(({ weekday, startMinute, endMinute, breakStart, breakEnd, branchId }) => ({ weekday, startMinute, endMinute, breakStart, breakEnd, branchId }))} />
      </div>
    </>
  );
}
