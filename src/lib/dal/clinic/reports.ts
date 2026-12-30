import "server-only";

import { and, asc, eq, isNull } from "drizzle-orm";
import { branches, categories, clinicEmployees, reportFavorites, serviceCategories } from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import type { ActiveSession } from "@/lib/auth/session";
import { loadOptions } from "@/lib/clinic/options";
import { CLINIC_REPORTS, isClinicReport, mayOpen, reportEntry, resolvePeriod, type ClinicReportKey } from "@/lib/clinic/reporting/catalogue";
import { dashboard } from "@/lib/clinic/reporting/dashboard";
import type { ReportParams } from "@/lib/clinic/reporting/facts";
import { RUN } from "@/lib/clinic/reporting/run";
import type { Database } from "@/db/client";
import { isUuid } from "@/lib/format/ids";
import { PermissionError } from "../session";
import { clinicRead } from "./write";

type Query = (key: string) => string | undefined;

/** The reports this account may open: its permissions, less what its own list leaves out. */
async function allowed(db: Database, session: ActiveSession): Promise<(key: ClinicReportKey) => boolean> {
  const own = session.user.isOwner
    ? null
    : ((await db.select({ reports: clinicEmployees.reports }).from(clinicEmployees).where(eq(clinicEmployees.userId, session.user.id)))[0]?.reports ?? null);
  return (key) => mayOpen(key, (permission) => can(session.grant, permission), own);
}

export async function reportLibrary() {
  const { session, db } = await clinicRead("clinic.view");
  const [may, stars] = await Promise.all([
    allowed(db, session),
    db.select({ report: reportFavorites.report }).from(reportFavorites).where(eq(reportFavorites.userId, session.user.id)),
  ]);
  const starred = new Set(stars.map((s) => s.report));
  return CLINIC_REPORTS.filter(may).map((key) => ({ key, category: reportEntry(key).category, starred: starred.has(key) }));
}

/** One report over what its address asks for. The page and the download both come through here. */
export async function openReport(key: string, query: Query) {
  const { session, db } = await clinicRead("clinic.view");
  if (!isClinicReport(key)) return null;
  const entry = reportEntry(key);
  if (!(await allowed(db, session))(key)) throw new PermissionError(entry.needs[0]);
  const { from, to, preset } = resolvePeriod(entry.period, { preset: query("preset"), from: query("from"), to: query("to") });
  const pick = (name: "employee" | "category" | "branch", on: boolean) => { const id = query(name); return on && id && isUuid(id) ? id : null; };
  const params: ReportParams = {
    from, to,
    // Their own totals are always theirs, whatever the address says.
    employeeId: key === "my_totals" ? session.user.id : pick("employee", entry.filters.includes("employee")),
    categoryId: pick("category", entry.filters.includes("category") || entry.filters.includes("itemCategory")),
    branchId: pick("branch", entry.filters.includes("branch")),
  };
  const result = await RUN[key](db, params, { cost: can(session.grant, "reports.financial") });
  return { key, entry, params, preset, result };
}

/** What a report can be narrowed by, and whether it is starred. */
export async function reportChoices(key: ClinicReportKey) {
  const { session, db } = await clinicRead("clinic.view");
  const { filters } = reportEntry(key);
  const has = (filter: (typeof filters)[number]) => filters.includes(filter);
  const [employees, groups, places, star] = await Promise.all([
    has("employee") ? db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees).orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName)) : [],
    has("category")
      ? db.select({ id: serviceCategories.id, name: serviceCategories.name }).from(serviceCategories).orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name))
      : has("itemCategory") ? db.select({ id: categories.id, name: categories.name }).from(categories).orderBy(asc(categories.name)) : [],
    has("branch") ? db.select({ id: branches.id, name: branches.name }).from(branches).where(isNull(branches.archivedAt)).orderBy(asc(branches.sortOrder), asc(branches.name)) : [],
    db.select().from(reportFavorites).where(and(eq(reportFavorites.userId, session.user.id), eq(reportFavorites.report, key))),
  ]);
  return { employees, categories: groups, branches: places, starred: star.length > 0 };
}

/** A star is the person's own shortcut, so it needs no more than an account and leaves no audit entry. */
export async function starReport(key: string, on: boolean) {
  const { session, db } = await clinicRead("clinic.view");
  if (!isClinicReport(key)) return;
  const row = { userId: session.user.id, report: key };
  if (on) await db.insert(reportFavorites).values(row).onConflictDoNothing();
  else await db.delete(reportFavorites).where(and(eq(reportFavorites.userId, row.userId), eq(reportFavorites.report, key)));
}

/** `leaders` compares people by name, so it goes only to whoever may open that report. */
export async function clinicDashboard(range: { from: string; to: string }) {
  const { session, db } = await clinicRead("clinic.reports");
  const [data, options, may] = await Promise.all([dashboard(db, range), loadOptions(db), allowed(db, session)]);
  return { ...data, leaders: may("performance") ? data.leaders : null, goals: options.goals, mayGoals: can(session.grant, "clinic.manage") };
}
