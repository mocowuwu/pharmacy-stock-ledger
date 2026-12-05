import { getTranslations } from "next-intl/server";
import { attendancePeriod, listClinics } from "@/lib/dal/attendance";
import { AuthenticationError, getCurrentSession, PermissionError } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { buildAttendanceExportModel } from "@/lib/attendance/export";
import { csvFilename, csvHeaders, toCsv } from "@/lib/format/csv";
import { formatDateTime } from "@/lib/format/date";
import { buildXlsx } from "@/lib/format/xlsx";
import { resolveRange } from "@/lib/reports/catalogue";
import { csvRows, workbook } from "@/lib/reports/export-file";

/** The attendance period as CSV (per person) or an Excel workbook (per person and per day). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const range = resolveRange({
    preset: url.searchParams.get("preset") ?? "month",
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  });
  try {
    const [rows, clinics] = await Promise.all([attendancePeriod(range.from, range.to), listClinics({ includeArchived: true })]);
    const t = await getTranslations();
    const zones = new Map(clinics.map((c) => [c.id, c.timezone]));
    const model = buildAttendanceExportModel(t as never, rows, (id) => zones.get(id) ?? "Asia/Jakarta");
    const filename = csvFilename(model.name, range.from, range.to);

    if (url.searchParams.get("format") === "xlsx") {
      const session = await getCurrentSession();
      const settings = await getSettings();
      const sheets = workbook(model, {
        business: settings.businessName || t("app.name"),
        title: t("attendance.report.title"),
        period: range.from === range.to ? range.from : `${range.from} — ${range.to}`,
        previous: null,
        printed: t("reports.workbook.generatedBy", {
          name: session?.user.fullName ?? "",
          when: formatDateTime(new Date(), session?.user.locale ?? "id"),
        }),
        labels: {
          summary: t("reports.workbook.summarySheet"),
          figure: t("reports.workbook.figure"),
          value: t("reports.workbook.thisPeriod"),
          previous: t("reports.workbook.previousPeriod"),
          change: t("reports.workbook.change"),
          comparedWith: t("reports.workbook.comparedWith"),
          notes: t("reports.workbook.notes"),
        },
      });
      return new Response(Buffer.from(buildXlsx(sheets)), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filename.replace(/\.csv$/u, ".xlsx")}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const [primary] = model.tables;
    return new Response(toCsv(primary.columns.map((c) => c.label), csvRows(primary)), { headers: csvHeaders(filename) });
  } catch (error) {
    if (error instanceof PermissionError) return new Response("Forbidden", { status: 403 });
    if (error instanceof AuthenticationError) return new Response("Unauthorized", { status: 401 });
    throw error;
  }
}
