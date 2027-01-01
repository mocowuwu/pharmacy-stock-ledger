/** The staff list, everybody's hours, and the shared access levels. */
export function staffTabs(t: (key: string) => string, may: { manage: boolean; access: boolean }) {
  return [
    { href: "/clinic/employees", label: t("clinic.nav.employees") },
    ...(may.manage ? [{ href: "/clinic/employees/schedule", label: t("clinic.employee.tab.schedule") }] : []),
    ...(may.access ? [{ href: "/clinic/employees/access", label: t("clinic.level.levels") }] : []),
  ];
}
