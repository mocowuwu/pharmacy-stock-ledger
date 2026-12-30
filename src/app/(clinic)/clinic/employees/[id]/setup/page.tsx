import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { column } from "../../../../_ui/styles";
import { EmployeeForm } from "../EmployeeForm";
import { EmployeeHead } from "../Head";
import { loadEmployee, startForm } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.employee.tab.setup") };
}

export default async function EmployeeSetupPage({ params }: PageProps<"/clinic/employees/[id]/setup">) {
  const data = await loadEmployee(params);
  if (!data.employee) notFound();
  return (
    <>
      <EmployeeHead data={data} />
      <div className={column}><EmployeeForm part="setup" initial={startForm(data)} username={data.account.username} isNew={false} services={data.services} branches={data.branches} maySuspend={data.mayAccess} /></div>
    </>
  );
}
