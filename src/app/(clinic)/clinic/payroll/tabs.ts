export function payrollTabs(t: (key: string) => string) {
  return [
    { href: "/clinic/payroll", label: t("clinic.payroll.runs") },
    { href: "/clinic/payroll/rates", label: t("clinic.payroll.rates") },
    { href: "/clinic/payroll/settings", label: t("clinic.nav.settings") },
  ];
}
