import "server-only";

import { and, asc, eq } from "drizzle-orm";
import { categories, clinicEmployees, reportFavorites, serviceCategories } from "@/db/schema";
import { branchCard } from "@/lib/branches/branches";
import { clinicsSeparate, listedAt, staffListedAt, type Listed } from "@/lib/branches/separate";
import { can } from "@/lib/auth/permissions";
import type { ActiveSession } from "@/lib/auth/session";
import { loadOptions, readOptions } from "@/lib/clinic/options";
import { CLINIC_REPORTS, isClinicReport, mayOpen, reportEntry, resolvePeriod, type ClinicReportKey } from "@/lib/clinic/reporting/catalogue";
import { dashboard } from "@/lib/clinic/reporting/dashboard";
import type { ReportParams } from "@/lib/clinic/reporting/facts";
import { RUN } from "@/lib/clinic/reporting/run";
import type { Database } from "@/db/client";
import { isUuid } from "@/lib/format/ids";
import { ALL_CLINICS, reportScope } from "../branches";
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
  const pick = (name: "employee" | "category", on: boolean) => { const id = query(name); return on && id && isUuid(id) ? id : null; };
  // The clinic that is open, another they may open, or all of theirs.
  const { clinic, ...scope } = reportScope(session, query("clinic"));
  const shared = entry.shared && !(await clinicsSeparate(db));
  const params: ReportParams = {
    from, to,
    // Their own totals are always theirs, whatever the address says.
    employeeId: key === "my_totals" ? session.user.id : pick("employee", entry.filters.includes("employee")),
    categoryId: pick("category", entry.filters.includes("category") || entry.filters.includes("itemCategory")),
    scope: shared ? undefined : scope,
  };
  const result = await RUN[key](db, params, { cost: can(session.grant, "reports.financial") });
  const several = session.branches.length > 1;
  const one = several && !shared && clinic !== ALL_CLINICS;
  return {
    key, entry, params, preset, result,
    /** Which clinic it is about; null while there is only one. "all" is every one of theirs. */
    clinic: several ? (shared ? ALL_CLINICS : clinic) : null,
    /** Its name, for the head of the page and the file. Blank for all of them. */
    clinicName: one ? (session.branches.find((b) => b.id === clinic)?.name ?? "") : "",
    /** Its address, for the letterhead. */
    card: one ? await branchCard(db, clinic) : null,
  };
}

/** What a report can be narrowed by, and whether it is starred. */
export async function reportChoices(key: ClinicReportKey, clinic?: string | null) {
  const { session, db } = await clinicRead("clinic.view");
  const { filters, ...entry } = reportEntry(key);
  const shared = entry.shared && !(await clinicsSeparate(db));
  // The people and headings of the clinics the report is about.
  const about = reportScope(session, clinic).branches;
  const listed = (table: Listed) => (about ? listedAt(table, about) : undefined);
  const has = (filter: (typeof filters)[number]) => filters.includes(filter);
  const [employees, groups, star] = await Promise.all([
    has("employee") ? db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees).where(about ? staffListedAt(about) : undefined).orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName)) : [],
    has("category")
      ? db.select({ id: serviceCategories.id, name: serviceCategories.name }).from(serviceCategories).where(listed(serviceCategories)).orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name))
      : has("itemCategory") ? db.select({ id: categories.id, name: categories.name }).from(categories).where(listed(categories)).orderBy(asc(categories.name)) : [],
    db.select().from(reportFavorites).where(and(eq(reportFavorites.userId, session.user.id), eq(reportFavorites.report, key))),
  ]);
  return { employees, categories: groups, clinics: !shared && session.branches.length > 1 ? session.branches.map(({ id, name }) => ({ id, name })) : [], starred: star.length > 0 };
}

/** A star is the person's own shortcut, so it needs no more than an account and leaves no audit entry. */
export async function starReport(key: string, on: boolean) {
  const { session, db } = await clinicRead("clinic.view");
  if (!isClinicReport(key)) return;
  const row = { userId: session.user.id, report: key };
  if (on) await db.insert(reportFavorites).values(row).onConflictDoNothing();
  else await db.delete(reportFavorites).where(and(eq(reportFavorites.userId, row.userId), eq(reportFavorites.report, key)));
}

const NO_GOALS = readOptions(null).goals;

/** `leaders` compares people by name, so it goes only to whoever may open that report. */
export async function clinicDashboard(range: { from: string; to: string }, clinic?: string | null) {
  const { session, db } = await clinicRead("clinic.reports");
  const { clinic: chosen, ...scope } = reportScope(session, clinic);
  // A goal is one clinic's; several added together have none.
  const everywhere = session.branches.length > 1 && chosen === ALL_CLINICS;
  const [data, options, may] = await Promise.all([dashboard(db, { ...range, scope }), loadOptions(db, chosen === ALL_CLINICS ? session.branch.id : chosen), allowed(db, session)]);
  return { ...data, clinic: session.branches.length > 1 ? chosen : null, leaders: may("performance") ? data.leaders : null, goals: everywhere ? NO_GOALS : options.goals, mayGoals: can(session.grant, "clinic.manage") };
}
