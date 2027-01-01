import { getTranslations } from "next-intl/server";
import { RecordBar } from "../../../_ui/parts";
import type { loadEmployee } from "./load";
import { employeeTabs } from "./tabs";

/** The head every one of a person's screens has. */
export async function EmployeeHead({ data }: { data: Awaited<ReturnType<typeof loadEmployee>> }) {
  const t = await getTranslations();
  const { id, account, employee, mayManage, mayPay, mayAccess, mayAttendance } = data;
  return (
    <RecordBar
      over={t(employee ? "clinic.employee.edit" : "clinic.employee.addNew")} title={employee?.displayName ?? account.name}
      close="/clinic/employees" record={`/clinic/employees/${id}`} tabs={employeeTabs(t, id, { manage: mayManage, pay: mayPay, access: mayAccess, saved: employee != null, attendance: mayAttendance })}
    />
  );
}
