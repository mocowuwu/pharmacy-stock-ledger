import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ClinicError } from "@/lib/dal/clinic/book";
import { readEmployee } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { today } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { TitleBar } from "../../../_ui/parts";
import { EmployeeForm, ShiftDays } from "./EmployeeForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.employees") };
}

export default async function EmployeePage({ params }: PageProps<"/clinic/employees/[id]">) {
  await requirePermission("clinic.manage");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  await getSettings();
  const data = await readEmployee(id).catch((error) => {
    if (error instanceof ClinicError) return null;
    throw error;
  });
  if (!data) notFound();
  const { account, employee, week, days } = data;
  return (
    <>
      <TitleBar title={employee?.displayName ?? account.name} />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-3 sm:p-5">
        <EmployeeForm
          initial={{
            userId: id, displayName: employee?.displayName ?? account.name, title: employee?.title ?? "", bio: employee?.bio ?? "",
            onlineBookable: employee?.onlineBookable ?? true, active: employee?.active ?? true,
            week: employee ? week.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute })) : [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
          }}
        />
        {employee && <ShiftDays userId={id} today={today()} days={days.map((d) => ({ day: d.day, start: d.startMinute, end: d.endMinute, reason: d.reason }))} />}
      </div>
    </>
  );
}
