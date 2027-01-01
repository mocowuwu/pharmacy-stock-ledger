import { getTranslations } from "next-intl/server";
import { AuthenticationError, getCurrentSession, PermissionError } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { csvFilename, csvHeaders, toCsv } from "@/lib/format/csv";
import { formatDateTime } from "@/lib/format/date";
import { buildXlsx } from "@/lib/format/xlsx";
import { csvRows, workbook, type ExportModel } from "@/lib/reports/export-file";

type Translate = Awaited<ReturnType<typeof getTranslations>>;

/**
 * Any clinic table as a file: CSV of its first table, or with `format=xlsx` a
 * workbook of all of them. `build` reads through the DAL, which is where the
 * permission is checked, so a route is no more open than its page.
 */
export async function exportResponse(
  request: Request,
  build: (t: Translate, query: (key: string) => string | undefined) => Promise<{ model: ExportModel; title: string; from: string; to: string; business?: string } | null>,
): Promise<Response> {
  const url = new URL(request.url);
  const query = (key: string) => url.searchParams.get(key) ?? undefined;
  try {
    const session = await getCurrentSession();
    if (!session) throw new AuthenticationError();
    // Read first: it is what sets the pharmacy's timezone, and "today" needs it.
    const settings = await getSettings();
    const t = await getTranslations();
    const built = await build(t, query);
    if (!built) return new Response("Not found", { status: 404 });
    const { model, title, from, to } = built;
    const filename = csvFilename(model.name, from, to);
    if (query("format") !== "xlsx") {
      const [primary] = model.tables;
      return new Response(toCsv(primary.columns.map((c) => c.label), csvRows(primary)), { headers: csvHeaders(filename) });
    }
    const sheets = workbook(model, {
      business: built.business || settings.businessName || t("app.name"),
      title,
      period: from === to ? from : `${from} — ${to}`,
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
