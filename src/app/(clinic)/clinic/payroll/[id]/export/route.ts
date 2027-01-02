import { exportResponse } from "@/lib/clinic/export-route";
import { isCut } from "@/lib/clinic/pay";
import { paperOf } from "@/lib/dal/branches";
import { readPayroll } from "@/lib/dal/clinic/staff";
import { isUuid } from "@/lib/format/ids";

/** One payroll: a row for each person, then every line commission was paid on. */
export async function GET(request: Request, { params }: RouteContext<"/clinic/payroll/[id]/export">) {
  const { id } = await params;
  return exportResponse(request, async (t) => {
    const run = isUuid(id) ? await readPayroll(id) : null;
    if (!run) return null;
    const col = (key: string) => t(`clinic.payroll.col.${key}`);
    const money = { format: "money" as const, width: 16 };
    const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
    const keys = ["wage", "fixed", "serviceSales", "productSales", "commission", "bonus", "tips", "total"] as const;
    const sum = (key: (typeof keys)[number]) => run.people.reduce((s, p) => s + p[key], 0);
    return {
      ...(run.branchId && { business: (await paperOf(run.branchId)).business }),
      title: t("clinic.nav.payroll"), from: run.fromDay, to: run.toDay,
      model: {
        name: "gaji", compares: false,
        summary: [{ label: t("clinic.payroll.totalPay"), value: sum("total"), format: "money" as const }],
        tables: [
          {
            title: t("clinic.payroll.runs"),
            columns: [
              { label: t("clinic.report.col.employee"), width: 26 }, { label: t("clinic.payroll.regular"), width: 12 }, { label: t("clinic.payroll.overtime"), width: 12 },
              { label: col("wages"), ...money }, { label: t("clinic.payroll.fixed"), ...money }, { label: t("clinic.payroll.serviceSales"), ...money }, { label: t("clinic.payroll.productSales"), ...money },
              { label: t("clinic.payroll.commission"), ...money }, { label: t("clinic.payroll.bonus"), ...money }, { label: col("withheld"), ...money }, { label: col("total"), ...money },
            ],
            rows: run.people.map((p) => [p.name, hours(p.regularMinutes), hours(p.overtimeMinutes), ...keys.map((k) => p[k])]),
            totals: [t("common.total"), null, null, ...keys.map(sum)],
          },
          {
            title: t("clinic.payroll.commission"),
            columns: [
              { label: t("clinic.report.col.employee"), width: 26 }, { label: t("clinic.payroll.line.day"), width: 12 }, { label: t("clinic.payroll.line.ticket"), width: 14 }, { label: t("clinic.payroll.line.what"), width: 34 },
              { label: t("clinic.payroll.line.base"), ...money }, { label: t("clinic.payroll.line.commission"), ...money }, { label: t("clinic.payroll.line.bonus"), ...money },
            ],
            rows: run.people.flatMap((p) => p.detail.map((d) => [p.name, d.day, d.ticket, isCut(d.kind) ? `${d.name} · ${t("clinic.payroll.cut")}` : d.name, d.base, d.commission, d.bonus])),
          },
        ],
        notes: [t("clinic.payroll.noTax")],
      },
    };
  });
}
