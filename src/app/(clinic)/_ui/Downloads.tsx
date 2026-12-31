import { useTranslations } from "next-intl";
import { PrintIcon } from "./PrintIcon";
import { neutral } from "./styles";

/** The end of a report's strip: the same figures as a spreadsheet, as CSV, or on paper. */
export function Downloads({ href }: { href: string }) {
  const t = useTranslations();
  const join = href.includes("?") ? "&" : "?";
  return (
    <>
      {/* Files, not pages: plain links, so the browser saves them. */}
      <a href={`${href}${join}format=xlsx`} download className={neutral}>{t("reports.exportXlsx")}</a>
      <a href={href} download className={neutral}>{t("reports.export")}</a>
      <PrintIcon />
    </>
  );
}
