import type { Tab } from "../../_ui/parts";

/** The forms themselves, and what clients answered, for whoever may read that. */
export const formTabs = (t: (key: string) => string, records: boolean): Tab[] => (records ? [
  { href: "/clinic/forms", label: t("clinic.nav.forms") }, { href: "/clinic/forms/responses", label: t("clinic.form.responses") },
] : []);
