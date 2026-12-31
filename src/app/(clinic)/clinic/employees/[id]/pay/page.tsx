import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Alert } from "@/app/(clinic)/_ui/form";
import { readEmployeePay } from "@/lib/dal/clinic/staff";
import { column } from "../../../../_ui/styles";
import { EmployeeHead } from "../Head";
import { loadEmployee } from "../load";
import { PayForm } from "./PayForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.employee.tab.pay") };
}

export default async function EmployeePayPage({ params }: PageProps<"/clinic/employees/[id]/pay">) {
  const t = await getTranslations();
  const person = await loadEmployee(params);
  if (!person.employee || !person.mayPay) notFound();
  const data = await readEmployeePay(person.id);
  if (!data) notFound();
  return (
    <>
      <EmployeeHead data={person} />
      <div className={column}>
        {data.contractor && <Alert tone="notice">{t("clinic.payroll.contractorNote")}</Alert>}
        <PayForm userId={person.id} pay={data.pay} attendees={data.attendees} profiles={data.profiles} services={data.services} exceptions={data.exceptions.map(({ serviceId, itemId, percent, value, name }) => ({ serviceId, itemId, percent, value, name }))} />
      </div>
    </>
  );
}
