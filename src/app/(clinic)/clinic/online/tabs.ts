/** The booking page's two sides: how it looks, and how it works. */
export const onlineTabs = (t: (key: string) => string) => [
  { href: "/clinic/online/design", label: t("clinic.site.design") },
  { href: "/clinic/online", label: t("clinic.site.settings") },
];
