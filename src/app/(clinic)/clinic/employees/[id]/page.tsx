import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { column } from "../../../_ui/styles";
import { EmployeeForm } from "./EmployeeForm";
import { EmployeeHead } from "./Head";
import { loadEmployee, startForm } from "./load";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.employee.tab.personal") };
}

export default async function EmployeePage({ params }: PageProps<"/clinic/employees/[id]">) {
  const data = await loadEmployee(params);
  return (
    <>
      <EmployeeHead data={data} />
      <div className={column}><EmployeeForm part="personal" initial={startForm(data)} username={data.account.username} isNew={!data.employee} services={data.services} branches={data.branches} maySuspend={data.mayAccess} /></div>
    </>
  );
}
