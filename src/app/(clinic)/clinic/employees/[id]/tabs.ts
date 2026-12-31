/** One person's screens. Pay and access show only to who may open them, and nothing more until they are saved. */
export function employeeTabs(t: (key: string) => string, id: string, rights: { pay: boolean; access: boolean; saved: boolean }) {
  const base = `/clinic/employees/${id}`;
  const tab = (path: string, key: string) => ({ href: `${base}${path}`, label: t(`clinic.employee.tab.${key}`) });
  if (!rights.saved) return [tab("", "personal"), ...(rights.access ? [tab("/account", "account")] : [])];
  return [
    tab("", "personal"), tab("/setup", "setup"), tab("/schedule", "schedule"),
    ...(rights.pay ? [tab("/pay", "pay")] : []), ...(rights.access ? [tab("/access", "access"), tab("/account", "account")] : []), tab("/portfolio", "portfolio"),
  ];
}
