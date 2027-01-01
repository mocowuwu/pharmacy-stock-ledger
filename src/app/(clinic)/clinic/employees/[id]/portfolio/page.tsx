import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listImages } from "@/lib/dal/clinic/site";
import { column } from "../../../../_ui/styles";
import { EmployeeForm } from "../EmployeeForm";
import { EmployeeHead } from "../Head";
import { loadEmployee, startForm } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.employee.tab.portfolio") };
}

export default async function EmployeePortfolioPage({ params }: PageProps<"/clinic/employees/[id]/portfolio">) {
  const data = await loadEmployee(params);
  if (!data.employee) notFound();
  const photo = (await listImages(["employee"])).find((p) => p.ownerId === data.id) ?? null;
  return (
    <>
      <EmployeeHead data={data} />
      <div className={column}><EmployeeForm part="portfolio" initial={startForm(data)} username={data.account.username} isNew={false} services={data.services} branches={data.branches} maySuspend={data.mayAccess} photo={photo} /></div>
    </>
  );
}
