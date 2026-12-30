import { getTranslations } from "next-intl/server";
import { clinicExportModel } from "@/lib/clinic/export";
import { clinicReport } from "@/lib/dal/clinic/reports";
import { AuthenticationError, getCurrentSession, PermissionError } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { csvFilename, csvHeaders, toCsv } from "@/lib/format/csv";
import { formatDateTime } from "@/lib/format/date";
import { buildXlsx } from "@/lib/format/xlsx";
import { resolveRange } from "@/lib/reports/catalogue";
import { csvRows, workbook } from "@/lib/reports/export-file";

/** The clinic report as CSV, or as a workbook with `format=xlsx`. The DAL checks the permission. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const text = (key: string) => url.searchParams.get(key) ?? undefined;
  try {
    const session = await getCurrentSession();
    if (!session) throw new AuthenticationError();
    // Read first: it is what sets the pharmacy's timezone, and "today" needs it.
    const settings = await getSettings();
    const range = resolveRange({ preset: text("preset"), from: text("from"), to: text("to") });
    const data = await clinicReport(range);
    const t = await getTranslations();
    const model = clinicExportModel(t, data);
    const filename = csvFilename(model.name, range.from, range.to);
    if (text("format") !== "xlsx") {
      const [primary] = model.tables;
      return new Response(toCsv(primary.columns.map((c) => c.label), csvRows(primary)), { headers: csvHeaders(filename) });
    }
    const sheets = workbook(model, {
      business: settings.businessName || t("app.name"),
      title: t("clinic.report.title"),
      period: range.from === range.to ? range.from : `${range.from} — ${range.to}`,
      previous: null,
      printed: t("reports.workbook.generatedBy", { name: session.user.fullName, when: formatDateTime(new Date(), session.user.locale) }),
      labels: {
        summary: t("reports.workbook.summarySheet"), figure: t("reports.workbook.figure"), value: t("reports.workbook.thisPeriod"),
        previous: t("reports.workbook.previousPeriod"), change: t("reports.workbook.change"), comparedWith: t("reports.workbook.comparedWith"), notes: t("reports.workbook.notes"),
      },
    });
    return new Response(Buffer.from(buildXlsx(sheets)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename.replace(/\.csv$/u, ".xlsx")}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof PermissionError) return new Response("Forbidden", { status: 403 });
    if (error instanceof AuthenticationError) return new Response("Unauthorized", { status: 401 });
    throw error;
  }
}
