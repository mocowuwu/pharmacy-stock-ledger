"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { formatClock } from "@/lib/attendance/schedule";
import { offReason } from "../../../_ui/time";
import { ShiftDialog } from "./ShiftDialog";

type Shift = { start: number; end: number; branchId: string; breakStart?: number | null; breakEnd?: number | null };
type Person = { id: string; name: string; days: Array<{ day: string; shift: Shift | null; /** The clinic they are at instead of this one. */ elsewhere: string | null; differs: boolean; reason: string | null }> };

/** A week of everybody's hours. Pressing a day that has not passed changes it. */
export function TeamWeek({ days, people, closed, today, places, here }: { days: Array<{ day: string; label: string }>; people: Person[]; closed: string[]; today: string; places: Array<{ id: string; name: string }>; here: string }) {
  const t = useTranslations();
  const [open, setOpen] = useState<{ person: Person; day: Person["days"][number]; at: { x: number; y: number } } | null>(null);
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[52rem] table-fixed border-b border-rule text-sm">
        <thead>
          <tr className="border-b border-rule text-muted">
            <th scope="col" className="sticky left-0 z-10 w-44 bg-surface px-4 py-2.5 text-left font-normal sm:px-6">{t("clinic.report.col.employee")}</th>
            {days.map((d) => <th key={d.day} scope="col" className={`border-l border-rule px-2 py-2.5 text-center font-normal whitespace-nowrap ${d.day === today ? "text-accent" : ""}`}>{d.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.id} className="border-b border-rule">
              <th scope="row" className="sticky left-0 z-10 bg-surface px-4 text-left font-medium sm:px-6"><Link href={`/clinic/employees/${p.id}/schedule`} className="flex min-h-14 items-center hover:text-accent hover:underline">{p.name}</Link></th>
              {p.days.map((d) => {
                const { shift, day, differs, reason, elsewhere } = d;
                const shut = closed.includes(day);
                const words = shift ? (
                  <>
                    {formatClock(shift.start)}–{formatClock(shift.end)}
                    {elsewhere != null && <span className="block text-xs text-muted">{t("clinic.branch.at", { name: elsewhere })}</span>}
                    {elsewhere == null && shift.breakStart != null && shift.breakEnd != null && <span className="block text-xs text-muted">{t("clinic.employee.breakAt", { from: formatClock(shift.breakStart), to: formatClock(shift.breakEnd) })}</span>}
                  </>
                ) : shut ? t("clinic.employee.closed") : reason ? offReason(t, reason) : t("clinic.employee.dayOff");
                const look = `tabular block min-h-14 w-full px-1.5 py-2 text-center ${shift && elsewhere == null ? (differs ? "bg-notice-soft" : "") : "bg-surface-2 text-muted"}`;
                return (
                  <td key={day} className="border-l border-rule p-0 align-top">
                    {day >= today && !shut
                      ? <button type="button" className={`${look} cursor-pointer hover:bg-accent-soft`} onClick={(e) => setOpen({ person: p, day: d, at: { x: e.clientX, y: e.clientY } })}>{words}</button>
                      : <span className={look}>{words}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
          {people.length === 0 && <tr><td colSpan={8} className="p-8 text-center text-muted italic">{t("clinic.employee.none")}</td></tr>}
        </tbody>
      </table>
      {open && (
        <ShiftDialog
          userId={open.person.id} name={open.person.name} day={open.day.day} today={today} differs={open.day.differs} at={open.at} onClose={() => setOpen(null)} places={places} usual={open.day.shift?.branchId ?? here}
          hours={open.day.shift && { start: open.day.shift.start, end: open.day.shift.end, breakStart: open.day.shift.breakStart ?? null, breakEnd: open.day.shift.breakEnd ?? null }}
        />
      )}
    </div>
  );
}
