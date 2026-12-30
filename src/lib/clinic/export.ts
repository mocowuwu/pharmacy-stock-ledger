import type { ExportModel } from "@/lib/reports/export-file";
import type { ClinicReport } from "@/lib/dal/clinic/reports";

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * The clinic report as tables of plain values. The screen, the CSV (the first
 * table) and the workbook are all written from this one description, so they
 * cannot disagree. Rupiah are integers everywhere.
 */
export function clinicExportModel(t: Translate, data: ClinicReport): ExportModel {
  const { figures } = data;
  const col = (key: string) => t(`clinic.report.col.${key}`);
  const money = { format: "money" as const, width: 16 };
  const int = { format: "int" as const, width: 11 };
  const sum = <T>(rows: readonly T[], pick: (row: T) => number) => rows.reduce((total, row) => total + pick(row), 0);
  const outcome = new Map<string, number>();
  for (const o of data.outcomes) outcome.set(o.status, (outcome.get(o.status) ?? 0) + o.count);

  return {
    name: "klinik",
    compares: false,
    summary: [
      { label: t("clinic.report.total"), value: figures.services + figures.products, format: "money" },
      { label: t("clinic.report.services"), value: figures.services, format: "money" },
      { label: t("clinic.report.products"), value: figures.products, format: "money" },
      { label: t("clinic.report.tax"), value: figures.tax, format: "money" },
      { label: t("clinic.report.discount"), value: figures.discount, format: "money" },
      { label: t("clinic.report.tips"), value: figures.tips, format: "money" },
      { label: t("clinic.report.tickets"), value: figures.tickets, format: "int" },
      { label: t("clinic.report.giftCards"), value: data.cards, format: "money" },
    ],
    tables: [
      {
        title: t("clinic.report.byDay"),
        columns: [{ label: col("day"), width: 12 }, { label: col("tickets"), ...int }, { label: col("services"), ...money }, { label: col("products"), ...money }, { label: col("total"), ...money }, { label: col("tax"), ...money }],
        rows: data.days.map((d) => [d.day, d.tickets, d.services, d.products, d.services + d.products, d.tax]),
        totals: [t("common.total"), sum(data.days, (d) => d.tickets), sum(data.days, (d) => d.services), sum(data.days, (d) => d.products), sum(data.days, (d) => d.services + d.products), sum(data.days, (d) => d.tax)],
      },
      {
        title: t("clinic.report.byService"),
        columns: [{ label: col("service"), width: 34 }, { label: col("category"), width: 20 }, { label: col("sessions"), ...int }, { label: col("prepaid"), ...int }, { label: col("price"), ...money }],
        rows: data.services.map((s) => [s.name, s.category, s.sessions, s.redeemed, s.sales]),
        totals: [t("common.total"), null, sum(data.services, (s) => s.sessions), sum(data.services, (s) => s.redeemed), sum(data.services, (s) => s.sales)],
      },
      {
        title: t("clinic.report.byEmployee"),
        columns: [{ label: col("employee"), width: 26 }, { label: col("tickets"), ...int }, { label: col("sessions"), ...int }, { label: col("minutes"), ...int }, { label: col("price"), ...money }, { label: col("tips"), ...money }],
        rows: data.people.map((p) => [p.name, p.tickets, p.services, p.minutes, p.sales, p.tips]),
        // Two people on one ticket both count it, so that column has no total.
        totals: [t("common.total"), null, sum(data.people, (p) => p.services), sum(data.people, (p) => p.minutes), sum(data.people, (p) => p.sales), sum(data.people, (p) => p.tips)],
      },
      {
        title: t("clinic.report.byTender"),
        columns: [{ label: col("tender"), width: 20 }, { label: col("count"), ...int }, { label: col("taken"), ...money }, { label: col("refunded"), ...money }, { label: col("net"), ...money }],
        rows: data.tenders.map((x) => [t(`clinic.tender.${x.tender}`), x.count, x.taken, x.refunded, x.taken - x.refunded]),
        totals: [t("common.total"), sum(data.tenders, (x) => x.count), sum(data.tenders, (x) => x.taken), sum(data.tenders, (x) => x.refunded), sum(data.tenders, (x) => x.taken - x.refunded)],
      },
      {
        title: t("clinic.report.outcomes"),
        columns: [{ label: col("status"), width: 20 }, { label: col("count"), ...int }],
        rows: [...outcome].map(([status, count]) => [t(`clinic.status.${status}`), count]),
        totals: [t("common.total"), sum([...outcome.values()], (n) => n)],
      },
      {
        title: t("clinic.report.balances"),
        columns: [{ label: col("client"), width: 28 }, { label: col("phone"), width: 18 }, { label: col("balance"), ...money }],
        rows: data.balances.map((b) => [b.name, b.phone, b.balance]),
        totals: [t("common.total"), null, sum(data.balances, (b) => b.balance)],
      },
    ],
    notes: [t("clinic.report.noteSales"), t("clinic.report.notePrices"), t("clinic.report.noteTenders"), t("clinic.report.noteBalances")],
  };
}
