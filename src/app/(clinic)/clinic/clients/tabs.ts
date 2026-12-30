import type { Tab } from "../../_ui/parts";

export const clientTabs = (t: (key: string) => string): Tab[] => [
  { href: "/clinic/clients", label: t("clinic.client.list") },
  { href: "/clinic/clients/referrals", label: t("clinic.referral.title") },
];
