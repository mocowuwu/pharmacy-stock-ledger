export function drawerTabs(t: (key: string) => string, manage: boolean) {
  return [
    { href: "/clinic/drawer", label: t("clinic.drawer.balances") },
    { href: "/clinic/drawer/petty", label: t("clinic.drawer.petty") },
    { href: "/clinic/drawer/drops", label: t("clinic.drawer.drops") },
    ...(manage ? [{ href: "/clinic/drawer/settings", label: t("clinic.nav.settings") }] : []),
  ];
}
