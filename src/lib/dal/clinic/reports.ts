import "server-only";

import { addDay } from "@/lib/attendance/schedule";
import { loadShifts } from "@/lib/clinic/book";
import {
  appointmentOutcomes, bookedMinutes, byEmployee, byService, clientsAdded, giftCardLiability, openBalances,
  paymentsByTender, referralSources, retention, salesByDay, salesFigures, type ClinicRange,
} from "@/lib/clinic/reports";
import { clinicEmployees } from "@/db/schema";
import { eq } from "drizzle-orm";
import { daysBetween } from "@/lib/format/date";
import { clinicRead } from "./write";

function previous(range: ClinicRange): ClinicRange {
  const length = daysBetween(range.from, range.to) + 1;
  return { from: addDay(range.from, -length), to: addDay(range.from, -1) };
}

/** The dashboard: one window, and the same length of time just before it. */
export async function clinicDashboard(range: ClinicRange) {
  const { db } = await clinicRead("clinic.reports");
  const before = previous(range);
  const days = Array.from({ length: Math.min(daysBetween(range.from, range.to) + 1, 366) }, (_, i) => addDay(range.from, i));
  const [figures, last, outcomes, added, seen, people, sources, booked, shiftOf, staff] = await Promise.all([
    salesFigures(db, range), salesFigures(db, before), appointmentOutcomes(db, range), clientsAdded(db, range),
    retention(db, range), byEmployee(db, range), referralSources(db, range), bookedMinutes(db, range),
    loadShifts(db, days),
    db.select({ id: clinicEmployees.userId }).from(clinicEmployees).where(eq(clinicEmployees.active, true)),
  ]);
  const rostered = days.reduce(
    (sum, day) => sum + staff.reduce((s, p) => { const x = shiftOf(p.id, day); return s + (x ? x.end - x.start : 0); }, 0), 0,
  );
  const count = (...status: string[]) =>
    outcomes.filter((o) => status.includes(o.status)).reduce((sum, o) => sum + o.count, 0);
  return {
    figures, last, added, seen, people, sources,
    /** Null when nobody was rostered: a share of nothing is not zero. */
    productivity: rostered > 0 ? booked / rostered : null,
    booked, rostered,
    appointments: count("scheduled", "checked_in", "closed"),
    noShows: count("no_show"),
    cancelled: count("cancelled"),
    online: outcomes.filter((o) => o.source === "online").reduce((sum, o) => sum + o.count, 0),
  };
}

export async function clinicReport(range: ClinicRange) {
  const { db } = await clinicRead("clinic.reports");
  const [figures, days, tenders, people, serviceRows, outcomes, balances, cards] = await Promise.all([
    salesFigures(db, range), salesByDay(db, range), paymentsByTender(db, range), byEmployee(db, range),
    byService(db, range), appointmentOutcomes(db, range), openBalances(db), giftCardLiability(db),
  ]);
  return { figures, days, tenders, people, services: serviceRows, outcomes, balances, cards };
}
export type ClinicReport = Awaited<ReturnType<typeof clinicReport>>;
