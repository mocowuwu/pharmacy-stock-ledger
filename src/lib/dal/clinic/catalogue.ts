import "server-only";

import { and, asc, eq, gte, ilike, isNull, ne, or, sql } from "drizzle-orm";
import {
  accessLevels,
  accessLevelUsers,
  branches,
  clinicEmployees,
  clinicShiftDays,
  clinicShifts,
  clinicTaxes,
  forms,
  items,
  packageItems,
  packageProducts,
  packages,
  payExceptions,
  resources,
  serviceCategories,
  serviceConsumables,
  serviceResources,
  services,
  serviceStaffTerms,
  serviceTaxes,
  users,
} from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import { today } from "@/lib/format/date";
import { loadLimits, loadSettings } from "@/lib/clinic/book";
import {
  activeForms,
  clearShiftDay,
  priceOfPackage,
  saveBranch,
  saveCategory,
  saveForm,
  savePackage,
  saveResource,
  saveService,
  saveSettings,
  saveShiftDay,
  type ClinicSettingsInput,
  type FormInput,
  type ServiceInput,
} from "@/lib/clinic/catalogue";
import { ClinicError } from "@/lib/clinic/errors";
import { clinicRead, clinicWrite } from "./write";

/* ---------------------------------------------------------------- services */

export async function listServices(options: { archived?: boolean } = {}) {
  const { db } = await clinicRead("clinic.view");
  const [categories, rows, packs, contents, goods] = await Promise.all([
    db.select().from(serviceCategories).where(isNull(serviceCategories.archivedAt))
      .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name)),
    db.select().from(services).orderBy(asc(services.sortOrder), asc(services.name)),
    db.select().from(packages).orderBy(asc(packages.name)),
    db
      .select({ packageId: packageItems.packageId, serviceId: services.id, name: services.name, qty: packageItems.qty })
      .from(packageItems)
      .innerJoin(services, eq(services.id, packageItems.serviceId)),
    db
      .select({ packageId: packageProducts.packageId, itemId: items.id, name: sql<string>`trim(${items.genericName} || ' ' || coalesce(${items.strength}, ''))`, price: items.defaultPrice, qty: packageProducts.qty })
      .from(packageProducts)
      .innerJoin(items, eq(items.id, packageProducts.itemId)),
  ]);
  const shown = <T extends { archivedAt: Date | null }>(list: T[]) =>
    list.filter((r) => (options.archived ? r.archivedAt != null : r.archivedAt == null));
  return {
    categories,
    services: shown(rows),
    packages: await Promise.all(
      shown(packs).map(async (p) => ({
        ...p,
        price: await priceOfPackage(db, p),
        items: contents.filter((c) => c.packageId === p.id),
        products: goods.filter((c) => c.packageId === p.id),
      })),
    ),
  };
}

/** What the service form needs: the service itself, and everything it can point at. */
export async function readServiceForm(serviceId: string | null) {
  const { db } = await clinicRead("clinic.manage");
  const [categories, people, rooms, [service], limits, recipe, taxes, taxIds, terms, [commission]] = await Promise.all([
    db.select().from(serviceCategories).where(isNull(serviceCategories.archivedAt)).orderBy(asc(serviceCategories.name)),
    db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees)
      .where(eq(clinicEmployees.active, true)).orderBy(asc(clinicEmployees.displayName)),
    db.select().from(resources).where(isNull(resources.archivedAt)).orderBy(asc(resources.name)),
    serviceId ? db.select().from(services).where(eq(services.id, serviceId)) : Promise.resolve([]),
    loadLimits(db, serviceId ? [serviceId] : []),
    serviceId
      ? db
          .select({ itemId: serviceConsumables.itemId, qty: serviceConsumables.qty, name: items.genericName, unit: items.unit })
          .from(serviceConsumables)
          .innerJoin(items, eq(items.id, serviceConsumables.itemId))
          .where(eq(serviceConsumables.serviceId, serviceId))
          .orderBy(asc(items.genericName))
      : Promise.resolve([]),
    db.select({ id: clinicTaxes.id, name: clinicTaxes.name, rateBps: clinicTaxes.rateBps }).from(clinicTaxes)
      .where(isNull(clinicTaxes.archivedAt)).orderBy(asc(clinicTaxes.name)),
    serviceId ? db.select({ id: serviceTaxes.taxId }).from(serviceTaxes).where(eq(serviceTaxes.serviceId, serviceId)) : Promise.resolve([]),
    serviceId ? db.select().from(serviceStaffTerms).where(eq(serviceStaffTerms.serviceId, serviceId)) : Promise.resolve([]),
    serviceId
      ? db.select({ percent: payExceptions.percent, value: payExceptions.value }).from(payExceptions)
          .where(and(isNull(payExceptions.userId), eq(payExceptions.serviceId, serviceId)))
      : Promise.resolve([]),
  ]);
  if (serviceId && !service) throw new ClinicError("service_not_found");
  return {
    categories, people, rooms, service: service ?? null, recipe, taxes,
    taxIds: taxIds.map((x) => x.id).filter((id) => taxes.some((x) => x.id === id)),
    terms: terms.map(({ userId, price, durationMinutes, backbar }) => ({ userId, price, durationMinutes, backbar })),
    commission: commission ?? null,
    employeeIds: serviceId ? (limits.people.get(serviceId) ?? []) : [],
    resourceIds: serviceId ? (limits.rooms.get(serviceId) ?? []) : [],
  };
}

/** Pharmacy items for a treatment's recipe. */
export async function searchSupplies(query: string) {
  const { db } = await clinicRead("clinic.manage");
  const text = query.trim();
  if (text.length < 2) return [];
  const like = `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
  return db
    .select({ id: items.id, name: items.genericName, brand: items.brandName, unit: items.unit, code: items.code })
    .from(items)
    .where(and(eq(items.status, "active"), or(ilike(items.genericName, like), ilike(items.brandName, like), ilike(items.code, like))))
    .orderBy(asc(items.genericName))
    .limit(12);
}

export async function writeService(input: ServiceInput) {
  return clinicWrite(
    "clinic.manage",
    (tx, session) => saveService(tx, input, session.user.id),
    (s) => ({
      action: input.id ? "service_edited" : "service_added", entityType: "services", entityId: s.id,
      after: { code: s.code, name: s.name, price: s.price, minutes: s.durationMinutes },
    }),
  );
}

export async function writeCategory(input: { id?: string | null; name: string; color: string }) {
  return clinicWrite(
    "clinic.manage",
    (tx) => saveCategory(tx, input),
    (c) => ({ action: input.id ? "category_edited" : "category_added", entityType: "service_categories", entityId: c.id, after: { name: c.name } }),
  );
}

export async function writePackage(input: Parameters<typeof savePackage>[1]) {
  return clinicWrite(
    "clinic.manage",
    (tx, session) => savePackage(tx, input, session.user.id),
    (p) => ({
      action: input.id ? "package_edited" : "package_added", entityType: "packages", entityId: p.id,
      after: { name: p.name, price: p.price, items: input.items },
    }),
  );
}

export async function writeResource(input: Parameters<typeof saveResource>[1]) {
  return clinicWrite(
    "clinic.manage",
    (tx) => saveResource(tx, input),
    (r) => ({ action: input.id ? "resource_edited" : "resource_added", entityType: "resources", entityId: r.id, after: { name: r.name, kind: r.kind } }),
  );
}

const ARCHIVABLE = { service: services, package: packages, resource: resources, form: forms, category: serviceCategories, branch: branches } as const;

/** Archived, never deleted: old tickets still name what was done. */
export async function setArchived(kind: keyof typeof ARCHIVABLE, id: string, archived: boolean) {
  return clinicWrite(
    "clinic.manage",
    async (tx) => {
      if (kind === "category" && archived) {
        const used = await tx.$count(services, and(eq(services.categoryId, id), isNull(services.archivedAt)));
        if (used > 0) throw new ClinicError("category_in_use");
      }
      // Nobody may be left working at a place that is closed.
      if (kind === "branch" && archived) {
        const [people, rooms] = await Promise.all([
          tx.$count(clinicEmployees, and(eq(clinicEmployees.branchId, id), eq(clinicEmployees.active, true))),
          tx.$count(resources, and(eq(resources.branchId, id), isNull(resources.archivedAt))),
        ]);
        if (people + rooms > 0) throw new ClinicError("branch_in_use", { people, rooms });
      }
      const table = ARCHIVABLE[kind];
      const [row] = await tx
        .update(table)
        .set({ archivedAt: archived ? new Date() : null })
        .where(eq(table.id, id))
        .returning({ id: table.id });
      if (!row) throw new ClinicError("not_found");
      return row;
    },
    () => ({ action: archived ? `${kind}_archived` : `${kind}_restored`, entityType: kind, entityId: id }),
  );
}

/** The clinic's addresses, those put away last. */
export async function listBranches() {
  const { db } = await clinicRead("clinic.view");
  return db
    .select({
      id: branches.id, name: branches.name, address: branches.address, phone: branches.phone, sortOrder: branches.sortOrder, archived: sql<boolean>`${branches.archivedAt} is not null`,
      people: sql<number>`(select count(*) from clinic.employees e where e.branch_id = "clinic"."branches"."id" and e.active)::int`,
      rooms: sql<number>`(select count(*) from clinic.resources r where r.branch_id = "clinic"."branches"."id" and r.archived_at is null)::int`,
    })
    .from(branches)
    .orderBy(sql`${branches.archivedAt} is not null`, asc(branches.sortOrder), asc(branches.name));
}

export async function writeBranch(input: Parameters<typeof saveBranch>[1]) {
  return clinicWrite("clinic.manage", (tx) => saveBranch(tx, input), (b) => ({
    action: input.id ? "branch_edited" : "branch_added", entityType: "branches", entityId: b.id, after: { name: b.name },
  }));
}

export async function listResources() {
  const { db } = await clinicRead("clinic.manage");
  const [rows, linked] = await Promise.all([
    db.select().from(resources).orderBy(sql`${resources.archivedAt} is not null`, asc(resources.sortOrder), asc(resources.name)),
    db.select({ resourceId: serviceResources.resourceId, name: services.name }).from(serviceResources)
      .innerJoin(services, eq(services.id, serviceResources.serviceId)).where(isNull(services.archivedAt)).orderBy(asc(services.name)),
  ]);
  return rows.map((r) => ({ ...r, services: linked.filter((l) => l.resourceId === r.id).map((l) => l.name) }));
}

/* ------------------------------------------------------------------ people */

export async function listEmployees() {
  const { db } = await clinicRead("clinic.manage");
  const [people, week, accounts] = await Promise.all([
    db
      .select({
        id: clinicEmployees.userId, name: clinicEmployees.displayName, title: clinicEmployees.title,
        active: clinicEmployees.active, onBook: clinicEmployees.onBook, onlineBookable: clinicEmployees.onlineBookable, username: users.username,
        contractor: clinicEmployees.contractor, color: clinicEmployees.color, level: accessLevels.name, isOwner: users.isOwner,
        phone: clinicEmployees.phone, email: clinicEmployees.email,
      })
      .from(clinicEmployees)
      .innerJoin(users, eq(users.id, clinicEmployees.userId))
      .leftJoin(accessLevelUsers, eq(accessLevelUsers.userId, clinicEmployees.userId))
      .leftJoin(accessLevels, eq(accessLevels.id, accessLevelUsers.levelId))
      .orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName)),
    db.select().from(clinicShifts),
    db
      .select({ id: users.id, name: users.fullName, username: users.username })
      .from(users)
      .where(and(eq(users.status, "active"), ne(users.kind, "attendee")))
      .orderBy(asc(users.fullName)),
  ]);
  const known = new Set(people.map((p) => p.id));
  return {
    employees: people.map((p) => ({ ...p, week: week.filter((w) => w.userId === p.id).sort((a, b) => a.weekday - b.weekday) })),
    /** Accounts with no column on the book yet. */
    candidates: accounts.filter((a) => !known.has(a.id)),
  };
}

export async function readEmployee(userId: string) {
  const { session, db } = await clinicRead("clinic.manage");
  const [[employee], [account], week, days, offered, places] = await Promise.all([
    db.select().from(clinicEmployees).where(eq(clinicEmployees.userId, userId)),
    db.select({ id: users.id, name: users.fullName, username: users.username, kind: users.kind, isOwner: users.isOwner }).from(users).where(eq(users.id, userId)),
    db.select().from(clinicShifts).where(eq(clinicShifts.userId, userId)).orderBy(asc(clinicShifts.weekday)),
    db.select().from(clinicShiftDays)
      .where(and(eq(clinicShiftDays.userId, userId), gte(clinicShiftDays.day, today())))
      .orderBy(asc(clinicShiftDays.day)),
    db.select({ id: services.id, name: services.name }).from(services).where(isNull(services.archivedAt)).orderBy(asc(services.name)),
    db.select({ id: branches.id, name: branches.name }).from(branches).where(isNull(branches.archivedAt)).orderBy(asc(branches.sortOrder), asc(branches.name)),
  ]);
  if (!account || account.kind === "attendee") throw new ClinicError("employee_not_found");
  return {
    account, employee: employee ?? null, week, days, services: offered, branches: places,
    mayPay: can(session.grant, "clinic.payroll"), mayAccess: can(session.grant, "users.manage"),
  };
}

export async function writeShiftDay(input: Parameters<typeof saveShiftDay>[1]) {
  return clinicWrite(
    "clinic.manage",
    (tx, session) => saveShiftDay(tx, input, session.user.id),
    () => ({ action: "shift_day_set", entityType: "employees", entityId: input.userId, after: { day: input.day, hours: input.hours, reason: input.reason } }),
  );
}

export async function removeShiftDay(userId: string, day: string) {
  return clinicWrite(
    "clinic.manage",
    (tx) => clearShiftDay(tx, userId, day),
    () => ({ action: "shift_day_cleared", entityType: "employees", entityId: userId, after: { day } }),
  );
}

/* ------------------------------------------------------- settings and forms */

export async function readClinicSettings() {
  const { db } = await clinicRead("clinic.manage");
  return loadSettings(db);
}

export async function writeClinicSettings(input: ClinicSettingsInput) {
  return clinicWrite(
    "clinic.manage",
    (tx, session) => saveSettings(tx, input, session.user.id),
    (row) => ({ action: "settings_saved", entityType: "settings", after: row }),
  );
}

/** Forms in use: the builder lists them, and staff pick one to hand over. */
export async function listForms(options: { drafts?: boolean } = {}) {
  const { db } = await clinicRead("clinic.view");
  return activeForms(db, options);
}

export async function writeForm(input: FormInput) {
  return clinicWrite(
    "clinic.manage",
    (tx, session) => saveForm(tx, input, session.user.id),
    (f) => ({ action: input.id ? "form_edited" : "form_added", entityType: "forms", entityId: f.id, after: { name: f.name, questions: f.fields.length } }),
  );
}
