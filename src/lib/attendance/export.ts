import type { ExportModel } from "@/lib/reports/export-file";
import type { PeriodRow } from "./board";
import { clockIn } from "./schedule";

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * The attendance period as a download: a table per person, and a table per
 * day. Time is in whole minutes, as numbers, so a column sums in a
 * spreadsheet -- the same reason money is a plain integer.
 */
export function buildAttendanceExportModel(
  t: Translate,
  rows: readonly PeriodRow[],
  zoneOf: (clinicId: string) => string,
): ExportModel {
  const sum = (pick: (r: PeriodRow) => number) => rows.reduce((total, r) => total + pick(r), 0);
  return {
    name: "kehadiran",
    summary: [
      { label: t("attendance.export.people"), value: rows.length, format: "int" },
      { label: t("attendance.export.daysWorked"), value: sum((r) => r.daysWorked), format: "int" },
      { label: t("attendance.export.daysAbsent"), value: sum((r) => r.daysAbsent), format: "int" },
      { label: t("attendance.export.lateDays"), value: sum((r) => r.totals.lateCount), format: "int" },
      { label: t("attendance.export.workedMinutes"), value: sum((r) => r.totals.workedMinutes), format: "int" },
      { label: t("attendance.export.overtimeApproved"), value: sum((r) => r.totals.overtime.approved), format: "int" },
    ],
    tables: [
      {
        title: t("attendance.export.perPerson"),
        columns: [
          { label: t("attendance.export.clinic"), width: 20 },
          { label: t("attendance.export.name"), width: 24 },
          { label: t("attendance.export.username"), width: 16 },
          { label: t("attendance.export.daysScheduled"), format: "int" },
          { label: t("attendance.export.daysWorked"), format: "int" },
          { label: t("attendance.export.daysAbsent"), format: "int" },
          { label: t("attendance.export.lateDays"), format: "int" },
          { label: t("attendance.export.lateMinutes"), format: "int" },
          { label: t("attendance.export.regularMinutes"), format: "int" },
          { label: t("attendance.export.overtimeApproved"), format: "int" },
          { label: t("attendance.export.overtimePending"), format: "int" },
          { label: t("attendance.export.earlyLeaveMinutes"), format: "int" },
          { label: t("attendance.export.workedMinutes"), format: "int" },
        ],
        rows: rows.map((r) => [
          r.clinicName,
          r.fullName,
          r.username,
          r.daysScheduled,
          r.daysWorked,
          r.daysAbsent,
          r.totals.lateCount,
          r.totals.lateMinutes,
          r.totals.regularMinutes,
          r.totals.overtime.approved,
          r.totals.overtime.pending,
          r.totals.earlyLeaveMinutes,
          r.totals.workedMinutes,
        ]),
        totals: [
          t("attendance.export.total"),
          null,
          null,
          sum((r) => r.daysScheduled),
          sum((r) => r.daysWorked),
          sum((r) => r.daysAbsent),
          sum((r) => r.totals.lateCount),
          sum((r) => r.totals.lateMinutes),
          sum((r) => r.totals.regularMinutes),
          sum((r) => r.totals.overtime.approved),
          sum((r) => r.totals.overtime.pending),
          sum((r) => r.totals.earlyLeaveMinutes),
          sum((r) => r.totals.workedMinutes),
        ],
      },
      {
        title: t("attendance.export.perDay"),
        columns: [
          { label: t("attendance.export.date"), width: 12 },
          { label: t("attendance.export.clinic"), width: 20 },
          { label: t("attendance.export.name"), width: 24 },
          { label: t("attendance.export.shift"), width: 14 },
          { label: t("attendance.export.in") },
          { label: t("attendance.export.out") },
          { label: t("attendance.export.lateMinutes"), format: "int" },
          { label: t("attendance.export.regularMinutes"), format: "int" },
          { label: t("attendance.export.overtimeApproved"), format: "int" },
          { label: t("attendance.export.overtimePending"), format: "int" },
          { label: t("attendance.export.workedMinutes"), format: "int" },
        ],
        rows: rows.flatMap((r) => {
          const zone = zoneOf(r.clinicId);
          return r.days.map((d) => [
            d.workDate,
            r.clinicName,
            r.fullName,
            d.shift ? `${clockIn(d.shift.start, zone)}–${clockIn(d.shift.end, zone)}` : t("attendance.noShift"),
            d.firstIn ? clockIn(d.firstIn, zone) : null,
            d.lastOut ? clockIn(d.lastOut, zone) : null,
            d.summary.lateMinutes,
            d.summary.regularMinutes,
            d.summary.overtime.approved,
            d.summary.overtime.pending,
            d.summary.workedMinutes,
          ]);
        }),
      },
    ],
    notes: [t("attendance.export.note")],
    compares: false,
  };
}
