"use client";

import { useTranslations } from "next-intl";
import { Icon } from "./icons";
import { iconButton } from "./styles";

/** The blue printer at the end of a strip. */
export function PrintIcon({ label }: { label?: string }) {
  const t = useTranslations();
  const says = label ?? t("clinic.print");
  return <button type="button" className={`${iconButton} text-accent!`} aria-label={says} title={says} onClick={() => window.print()}><Icon name="print" /></button>;
}
