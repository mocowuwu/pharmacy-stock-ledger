/** The staff list, everybody's hours, and the shared access levels. */
export function staffTabs(t: (key: string) => string, mayAccess: boolean) {
  return [
    { href: "/clinic/employees", label: t("clinic.nav.employees") },
    { href: "/clinic/employees/schedule", label: t("clinic.employee.tab.schedule") },
    ...(mayAccess ? [{ href: "/clinic/employees/access", label: t("clinic.level.levels") }] : []),
  ];
}
