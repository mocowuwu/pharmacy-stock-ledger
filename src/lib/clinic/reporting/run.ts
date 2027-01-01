import type { Database } from "@/db/client";
import type { ExportModel, ExportTable } from "@/lib/reports/export-file";
import type { ClinicReportKey } from "./catalogue";
import * as clients from "./clients";
import { AWAY_DAYS } from "./clients";
import { add, type Cell, type ReportParams, type ReportResult } from "./facts";
import * as goods from "./goods";
import * as history from "./history";
import * as cash from "./money";
import { CREDIT_DAYS } from "./money";
import * as sales from "./sales";
import * as staff from "./staff";

type Run = (tx: Database, p: ReportParams, may: { cost: boolean }) => Promise<ReportResult>;

/** Every report in the catalogue, and nothing that is not: the type says so. */
export const RUN: Record<ClinicReportKey, Run> = {
  sales_totals: sales.salesTotalsReport,
  sales_by_day: (tx, p) => sales.salesByReport(tx, p, "day"),
  sales_by_weekday: (tx, p) => sales.salesByReport(tx, p, "weekday"),
  sales_by_hour: (tx, p) => sales.salesByReport(tx, p, "hour"),
  sales_by_week: (tx, p) => sales.salesByReport(tx, p, "week"),
  sales_by_month: (tx, p) => sales.salesByReport(tx, p, "month"),
  sales_by_employee_category: sales.byEmployeeCategory,
  sales_by_city: (tx, p) => sales.byPlace(tx, p, "city"),
  sales_by_postcode: (tx, p) => sales.byPlace(tx, p, "postcode"),
  open_tickets: sales.openTickets,
  forecast: sales.forecast,
  my_totals: sales.myTotals,
  product_share: sales.productShare,
  promotions: sales.promotionSummary,
  ticket_referrals: sales.ticketReferralsReport,
  deposits: sales.deposits,
  memberships: sales.membershipValue,
  package_sales: sales.packageSales,
  ended_tickets: sales.endedTickets,

  history_sales: history.historySales,
  history_items: history.historyItems,
  history_staff: history.historyStaff,

  new_clients: clients.newClients,
  new_client_survey: clients.newClientSurvey,
  client_spending: clients.clientSpending,
  items_sold: clients.itemsSold,
  not_returning: clients.notReturning,
  no_shows: clients.noShows,
  balances: clients.clientBalances,
  points: clients.pointsBalances,
  heard_from: clients.heardFrom,
  client_referrals: clients.clientReferrals,
  bad_contacts: clients.badContacts,
  cancelled_online: clients.cancelledOnline,

  service_statistics: goods.serviceStatistics,
  services_by_category: goods.servicesByCategory,
  services_by_category_day: goods.servicesByCategoryDay,
  prepaid_balances: goods.prepaidBalances,
  product_statistics: (tx, p, may) => goods.productStatistics(tx, p, may.cost),
  products_by_category: goods.productsByCategory,
  shelf_by_supplier: (tx, p, may) => goods.shelfBySupplier(tx, p, may.cost),
  supplies_used: (tx, p, may) => goods.suppliesUsed(tx, p, may.cost),

  performance: staff.performanceReport,
  percentage_booked: staff.percentageBooked,
  hours_by_category: staff.hoursByCategory,
  employee_clients: staff.employeeClients,
  hours_worked: staff.hoursWorked,
  tips: staff.tipsClaimed,
  returns: staff.returnsByEmployee,
  commission: staff.commissionDetails,

  gift_sales: (tx, p) => cash.giftCardMoves(tx, p, true),
  gift_sales_by_month: (tx, p) => cash.giftCardMonths(tx, p, true),
  gift_redeemed: (tx, p) => cash.giftCardMoves(tx, p, false),
  gift_redeemed_by_month: (tx, p) => cash.giftCardMonths(tx, p, false),
  gift_unused: cash.giftCardsUnused,
  gift_outstanding: cash.giftCardsOutstanding,

  online_income: goods.onlineIncome,
  online_by_employee: goods.onlineByEmployee,
  online_clients: goods.onlineClients,

  expenses: cash.expenseDetails,
  profit_loss: cash.profitAndLoss,
  ledger: cash.generalLedger,

  campaign_results: cash.campaignResults,
};

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** 1 is Monday, as the week starts here. */
const weekdayName = (weekday: number, locale: string) =>
  new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, weekday)));

/**
 * A report in words, as the one description the screen, the paper, the CSV and
 * the workbook are all written from.
 */
export function reportModel(t: Translate, locale: string, key: ClinicReportKey, result: ReportResult): ExportModel {
  const cell = (value: Cell): string | number | null =>
    value == null || typeof value !== "object" ? value : "weekday" in value ? weekdayName(value.weekday, locale) : t(value.t, value.v);
  const table = (x: ReportResult["tables"][number]): ExportTable => ({
    title: t(`clinic.report.table.${x.key}`),
    columns: x.columns.map((c) => ({ label: t(`clinic.report.col.${c.key}`), format: c.format, width: c.width })),
    rows: x.rows.map((row) => row.map(cell)),
    totals: x.rows.length > 1 && x.columns.some((c) => c.sum)
      ? x.columns.map((c, i) => (i === 0 ? t("common.total") : c.sum ? add(x.rows, (row) => Number(row[i] ?? 0)) : null))
      : undefined,
  });
  return {
    name: `klinik-${key.replaceAll("_", "-")}`,
    compares: false,
    summary: result.figures.map((f) => ({ label: t(`clinic.report.figure.${f.key}`), value: f.value, format: f.format })),
    tables: result.tables.map(table),
    notes: (result.notes ?? []).map((n) => t(`clinic.report.note.${n}`, { days: n === "campaigns" ? CREDIT_DAYS : AWAY_DAYS })),
  };
}
