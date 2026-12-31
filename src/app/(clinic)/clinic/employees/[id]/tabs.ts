/** One person's screens. Pay and access show only to who may open them, and nothing more until they are saved. */
export function employeeTabs(t: (key: string) => string, id: string, rights: { manage: boolean; pay: boolean; access: boolean; saved: boolean; attendance?: boolean }) {
  const base = `/clinic/employees/${id}`;
  const tab = (path: string, key: string) => ({ href: `${base}${path}`, label: t(`clinic.employee.tab.${key}`) });
  const access = rights.access ? [tab("/access", "access"), tab("/account", "account")] : [];
  if (!rights.manage) return access;
  if (!rights.saved) return [tab("", "personal"), ...access];
  return [
    tab("", "personal"), tab("/setup", "setup"), tab("/schedule", "schedule"), ...(rights.pay ? [tab("/pay", "pay")] : []), ...(rights.attendance ? [tab("/attendance", "attendance")] : []), ...access, tab("/portfolio", "portfolio"),
  ];
}
