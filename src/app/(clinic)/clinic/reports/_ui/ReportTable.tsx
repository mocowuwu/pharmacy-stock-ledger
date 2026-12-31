import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { formatDate } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import type { ColumnFormat, ExportTable } from "@/lib/reports/export-file";
import { Panel } from "../../../_ui/parts";

/** How many rows a screen draws. Paper and the downloads always have them all. */
const ON_SCREEN = 200;

export async function shower() {
  const locale = (await getLocale()) as "id" | "en";
  const number = new Intl.NumberFormat(locale);
  const month = new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" });
  return (value: string | number | null | undefined, format?: ColumnFormat): string => {
    if (value == null) return "";
    if (typeof value === "string") {
      if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) return formatDate(value, locale);
      if (/^\d{4}-\d{2}$/u.test(value)) return month.format(new Date(`${value}-01T00:00:00Z`));
      return value;
    }
    if (format === "money") return value < 0 ? `−${formatMoney(-value)}` : formatMoney(value);
    if (format === "percent") return `${number.format(Math.round(value / 10) / 10)}%`;
    return number.format(value);
  };
}

/**
 * One table of a report. With room it is a table; without, each row of a wide
 * one is a card that names its own figures, because ten columns do not fit a
 * phone. `details` is where each row leads, `formats` gives a row its own.
 */
export async function ReportTable({ table, details, formats }: { table: ExportTable; details?: Array<string | null>; formats?: Array<ColumnFormat | undefined> }) {
  const t = await getTranslations();
  const show = await shower();
  const { columns, rows, totals } = table;
  const wide = columns.length > 4;
  const many = columns.length > 5;
  const pad = columns.length > 3 ? "px-2" : "px-3";
  const extra = rows.length > ON_SCREEN;
  const cells = (row: Array<string | number | null>, own?: ColumnFormat) =>
    columns.map((c, x) => (
      <td key={x} className={`${pad} py-2 align-top first:pl-5 last:pr-5 ${c.format ? "tabular text-right whitespace-nowrap" : "min-w-20"}`}>{show(row[x], c.format && (own ?? c.format))}</td>
    ));
  return (
    <Panel title={table.title} // On paper a short table stays whole; a long one starts where there is room.
      className={`@container min-w-0 print:mb-5 ${rows.length <= 12 ? "break-inside-avoid-page" : ""} ${wide ? "sm:col-span-2" : ""}`}>
      {rows.length === 0 ? <p className="px-5 pt-2 pb-6 text-center text-sm text-muted italic">{t("reports.noData")}</p> : (
        <>
          {wide && (
            <ul className={`print:hidden ${many ? "@3xl:hidden" : "@lg:hidden"}`}>
              {rows.slice(0, ON_SCREEN).map((row, i) => (
                <li key={i} className="border-b border-rule px-5 py-3 text-sm even:bg-[#fafafa]">
                  <p className="mb-1.5 font-medium">{show(row[0], columns[0].format) || "–"}</p>
                  <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1">
                    {columns.slice(1).map((c, x) => {
                      const value = show(row[x + 1], c.format);
                      return value ? <div key={x} className="contents"><dt className="text-muted">{c.label}</dt><dd className={`max-w-56 text-right ${c.format ? "tabular" : ""}`}>{value}</dd></div> : null;
                    })}
                  </dl>
                </li>
              ))}
              {totals && (
                <li className="bg-[#e9e9e9] px-5 py-3 text-sm font-medium">
                  <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1">
                    {columns.map((c, x) => (x > 0 && totals[x] != null ? <div key={x} className="contents"><dt>{t("clinic.report.totalOf", { what: c.label })}</dt><dd className="tabular text-right">{show(totals[x], c.format)}</dd></div> : null))}
                  </dl>
                </li>
              )}
            </ul>
          )}
          <div className={`overflow-x-auto pb-3 ${many ? "hidden @3xl:block print:block" : wide ? "hidden @lg:block print:block" : ""}`}>
            <table className="w-full text-[0.8125rem] print:text-xs">
              <thead><tr className="border-b border-rule text-left text-muted">{columns.map((c, x) => <th key={x} scope="col" className={`${pad} py-2 font-normal first:pl-5 last:pr-5 ${c.format ? "text-right" : ""}`}>{c.label}</th>)}{details && <th className="print:hidden"><span className="sr-only">{t("clinic.report.details")}</span></th>}</tr></thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i} className={`border-b border-rule even:bg-[#fafafa] ${i >= ON_SCREEN ? "hidden print:table-row" : ""}`}>
                    {cells(row, formats?.[i])}
                    {details && <td className="py-0 pr-4 text-right print:hidden">{details[i] && <Link href={details[i]} className="inline-flex min-h-11 items-center font-medium text-accent hover:underline pointer-fine:min-h-0">{t("clinic.report.details")}</Link>}</td>}
                  </tr>
                ))}
              </tbody>
              {totals && <tfoot><tr className="bg-[#e9e9e9] font-medium">{cells(totals)}{details && <td className="print:hidden" />}</tr></tfoot>}
            </table>
          </div>
          {extra && <p className="border-t border-rule px-5 py-3 text-sm text-muted print:hidden">{t("clinic.report.more", { shown: ON_SCREEN, all: rows.length })}</p>}
        </>
      )}
    </Panel>
  );
}
