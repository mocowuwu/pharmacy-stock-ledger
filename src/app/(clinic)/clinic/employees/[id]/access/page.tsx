import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CLINIC_REPORTS, reportEntry } from "@/lib/clinic/reporting/catalogue";
import { readAccess } from "@/lib/dal/clinic/staff";
import { Panel } from "../../../../_ui/parts";
import { column } from "../../../../_ui/styles";
import { EmployeeHead } from "../Head";
import { loadEmployee } from "../load";
import { AccessForm } from "./AccessForm";
import { groupBy } from "@/lib/format/group";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.employee.tab.access") };
}

export default async function EmployeeAccessPage({ params }: PageProps<"/clinic/employees/[id]/access">) {
  const [t, data] = await Promise.all([getTranslations(), loadEmployee(params, "account")]);
  if (!data.mayAccess) notFound();
  const { levels, person, permissions } = await readAccess(data.id);
  return (
    <>
      <EmployeeHead data={data} />
      <div className={column}>
        {person && !person.isOwner ? (
          <AccessForm
            userId={data.id} levelId={person.levelId} permissions={permissions} levels={levels.map(({ id, name }) => ({ id, name }))} reports={data.employee?.reports ?? null} places={data.places} opens={data.access} yours={data.yours}
            // Their own totals are always theirs to read.
            groups={!data.employee ? [] : [...groupBy(CLINIC_REPORTS.filter((key) => key !== "my_totals"), (key) => reportEntry(key).category)]
              .map(([category, keys]) => ({ key: category, label: t(`clinic.report.category.${category}`), reports: keys.map((key) => ({ id: key, name: t(`clinic.report.names.${key}.title`) })) }))}
          />
        ) : (
          <Panel title={t("clinic.employee.tab.access")}><p className="px-5 pb-5 text-sm">{t(person ? "clinic.level.owner" : "clinic.level.suspended")}</p></Panel>
        )}
      </div>
    </>
  );
}
