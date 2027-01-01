import { getLocale } from "next-intl/server";
import { exportResponse } from "@/lib/clinic/export-route";
import { reportModel } from "@/lib/clinic/reporting/run";
import { openReport } from "@/lib/dal/clinic/reports";

/** Any clinic report as CSV, or as a workbook with `format=xlsx`: the same reading as its page. */
export async function GET(request: Request, { params }: RouteContext<"/clinic/reports/[report]/export">) {
  const { report } = await params;
  return exportResponse(request, async (t, query) => {
    const opened = await openReport(report, query);
    if (!opened) return null;
    const { key, params: p, result, clinic, clinicName, card } = opened;
    return { business: card?.name, model: reportModel(t, await getLocale(), key, result), title: [t(`clinic.report.names.${key}.title`), clinicName || (clinic && t("clinic.branch.all"))].filter(Boolean).join(" · "), from: p.from, to: p.to };
  });
}
