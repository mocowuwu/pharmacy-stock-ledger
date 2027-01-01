import { getTranslations } from "next-intl/server";
import { ClinicError } from "@/lib/clinic/errors";
import { takeExport } from "@/lib/dal/clinic/import";
import { AuthenticationError, PermissionError } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { today } from "@/lib/format/date";
import { buildXlsx } from "@/lib/format/xlsx";

/** `?kind=clients` and the like, as a workbook the import above reads back. */
export async function GET(request: Request) {
  try {
    // Read first: it is what sets the pharmacy's timezone, and "today" needs it.
    await getSettings();
    const { kind, table } = await takeExport(new URL(request.url).searchParams.get("kind"));
    const t = await getTranslations();
    const file = buildXlsx([{
      name: t(`clinic.import.kind.${kind}`), textColumns: true, freezeHeader: true,
      widths: table.header.map((h, i) => Math.min(50, Math.max(h.length + 2, ...table.rows.slice(0, 200).map((r) => r[i].length + 1)))),
      rows: [{ cells: table.header, style: "header" as const }, ...table.rows.map((cells) => ({ cells }))],
    }]);
    return new Response(Buffer.from(file), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${kind}-${today()}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof PermissionError) return new Response("Forbidden", { status: 403 });
    if (error instanceof AuthenticationError) return new Response("Unauthorized", { status: 401 });
    if (error instanceof ClinicError) return new Response("Not found", { status: 404 });
    throw error;
  }
}
