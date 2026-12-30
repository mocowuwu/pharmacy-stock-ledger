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
  const { id, week, days } = data;
  return (
    <>
      <EmployeeHead data={data} />
      <div className={column}>
        <ShiftDays userId={id} name={data.employee.displayName} today={today()} days={days.map((d) => ({ day: d.day, start: d.startMinute, end: d.endMinute, breakStart: d.breakStart, breakEnd: d.breakEnd, reason: d.reason }))} />
        <WeekForm userId={id} initial={week.map(({ weekday, startMinute, endMinute, breakStart, breakEnd }) => ({ weekday, startMinute, endMinute, breakStart, breakEnd }))} />
      </div>
    </>
  );
}
