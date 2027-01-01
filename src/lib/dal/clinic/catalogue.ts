import "server-only";

import { and, asc, eq, gte, ilike, isNull, ne, or, sql } from "drizzle-orm";
import {
  accessLevels,
  accessLevelUsers,
  batches,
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
  serviceBranches,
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
import { branchesOfUsers, setUserBranches } from "@/lib/branches/access";
import { allBranches, branchNameSql } from "@/lib/branches/branches";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { clinicsSeparate, listedAt, separateClinics, staffListedAt } from "@/lib/branches/separate";
import { loadLimits, loadSettings } from "@/lib/clinic/book";
import {
  activeForms,
  archiveBranch, restoreBranch,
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
import { assertKnown, isMine, known, mine } from "../branches";
import { PermissionError } from "../session";
import { anyOf, assertClinics, assertMine, assertMyStaff, clinicRead, clinicWrite, need } from "./write";

/* ---------------------------------------------------------------- services */

export async function listServices(options: { archived?: boolean } = {}) {
  const { db, session } = await clinicRead("clinic.view");
  const here = session.branch.id;
  const [categories, rows, packs, contents, goods] = await Promise.all([
    db.select().from(serviceCategories).where(and(isNull(serviceCategories.archivedAt), listedAt(serviceCategories, here)))
      .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name)),
    db.select().from(services).where(listedAt(services, here)).orderBy(asc(services.sortOrder), asc(services.name)),
    db.select().from(packages).where(listedAt(packages, here)).orderBy(asc(packages.name)),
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
  const { db, session } = await clinicRead("clinic.manage");
  const here = session.branch.id;
  const [categories, people, rooms, [service], limits, recipe, taxes, taxIds, terms, [commission], places, offered, apart] = await Promise.all([
    db.select().from(serviceCategories).where(and(isNull(serviceCategories.archivedAt), listedAt(serviceCategories, here))).orderBy(asc(serviceCategories.name)),
    db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees)
      .where(and(eq(clinicEmployees.active, true), staffListedAt(here))).orderBy(asc(clinicEmployees.displayName)),
    db.select().from(resources).where(isNull(resources.archivedAt)).orderBy(asc(resources.name)),
    serviceId ? db.select().from(services).where(and(eq(services.id, serviceId), known(session, services))) : Promise.resolve([]),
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
      .where(and(isNull(clinicTaxes.archivedAt), listedAt(clinicTaxes, here))).orderBy(asc(clinicTaxes.name)),
    serviceId ? db.select({ id: serviceTaxes.taxId }).from(serviceTaxes).where(eq(serviceTaxes.serviceId, serviceId)) : Promise.resolve([]),
    serviceId ? db.select().from(serviceStaffTerms).where(eq(serviceStaffTerms.serviceId, serviceId)) : Promise.resolve([]),
    serviceId
      ? db.select({ percent: payExceptions.percent, value: payExceptions.value }).from(payExceptions)
          .where(and(isNull(payExceptions.userId), eq(payExceptions.serviceId, serviceId)))
      : Promise.resolve([]),
    allBranches(db),
    serviceId ? db.select({ id: serviceBranches.branchId }).from(serviceBranches).where(eq(serviceBranches.serviceId, serviceId)) : Promise.resolve([]),
    clinicsSeparate(db),
  ]);
  if (serviceId && !service) throw new ClinicError("service_not_found");
  return {
    categories, people, service: service ?? null, recipe, taxes,
    rooms: rooms.filter((room) => !apart || room.branchId === here).map((room) => ({ ...room, clinic: !apart && places.length > 1 ? (places.find((p) => p.id === room.branchId)?.name ?? null) : null })),
    // Each clinic has services of its own, so there is nowhere else to offer this one.
    clinics: apart ? [] : places.map(({ id, name }) => ({ id, name })), branchIds: offered.map((o) => o.id),
    taxIds: taxIds.map((x) => x.id).filter((id) => taxes.some((x) => x.id === id)),
    terms: terms.map(({ userId, price, durationMinutes, backbar }) => ({ userId, price, durationMinutes, backbar })),
    commission: commission ?? null,
    employeeIds: serviceId ? (limits.people.get(serviceId) ?? []) : [],
    resourceIds: serviceId ? (limits.rooms.get(serviceId) ?? []) : [],
  };
}

/** Pharmacy items for a treatment's recipe. */
export async function searchSupplies(query: string) {
  const { db, session } = await clinicRead("clinic.manage");
  const text = query.trim();
  if (text.length < 2) return [];
  const like = `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
  return db
    .select({ id: items.id, name: items.genericName, brand: items.brandName, unit: items.unit, code: items.code })
    .from(items)
    .where(and(eq(items.status, "active"), listedAt(items, session.branch.id), or(ilike(items.genericName, like), ilike(items.brandName, like), ilike(items.code, like))))
    .orderBy(asc(items.genericName))
    .limit(12);
}

export async function writeService(input: ServiceInput) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      await assertKnown(tx, session, services, [input.id], "service_not_found");
      return saveService(tx, input, session.user.id, session.branch.id);
    },
    (s) => ({
      action: input.id ? "service_edited" : "service_added", entityType: "services", entityId: s.id,
      after: { code: s.code, name: s.name, price: s.price, minutes: s.durationMinutes },
    }),
  );
}

export async function writeCategory(input: { id?: string | null; name: string; color: string }) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      await assertKnown(tx, session, serviceCategories, [input.id], "category_not_found");
      return saveCategory(tx, input, session.branch.id);
    },
    (c) => ({ action: input.id ? "category_edited" : "category_added", entityType: "service_categories", entityId: c.id, after: { name: c.name } }),
  );
}

export async function writePackage(input: Parameters<typeof savePackage>[1]) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      await assertKnown(tx, session, packages, [input.id], "package_not_found");
      return savePackage(tx, input, session.user.id, session.branch.id);
    },
    (p) => ({
      action: input.id ? "package_edited" : "package_added", entityType: "packages", entityId: p.id,
      after: { name: p.name, price: p.price, items: input.items },
    }),
  );
}

export async function writeResource(input: Parameters<typeof saveResource>[1]) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      const branchId = input.branchId ?? (input.id ? undefined : session.branch.id);
      if (input.id) await assertMine(tx, session, resources, input.id);
      assertClinics(session, [branchId]);
      return saveResource(tx, { ...input, branchId });
    },
    (r) => ({ action: input.id ? "resource_edited" : "resource_added", entityType: "resources", entityId: r.id, after: { name: r.name, kind: r.kind } }),
  );
}

const ARCHIVABLE = { service: services, package: packages, resource: resources, form: forms, category: serviceCategories, branch: branches } as const;

/** Archived, never deleted: old tickets still name what was done. */
export async function setArchived(kind: keyof typeof ARCHIVABLE, id: string, archived: boolean) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      if (kind === "resource") await assertMine(tx, session, resources, id);
      if (kind === "category" && archived) {
        const used = await tx.$count(services, and(eq(services.categoryId, id), isNull(services.archivedAt)));
        if (used > 0) throw new ClinicError("category_in_use");
      }
      if (kind === "branch") {
        assertClinics(session, [archived ? id : null]);
        return archived ? archiveBranch(tx, id) : restoreBranch(tx, id);
      }
      const table = ARCHIVABLE[kind];
      if (kind !== "resource") await assertKnown(tx, session, table as typeof services, [id]);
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

/** The business's clinics, those put away last, with what each one holds. */
export async function listBranches() {
  const { db, session } = await clinicRead("clinic.view");
  const rows = await db
    .select({
      id: branches.id, name: branches.name, shownAs: branchNameSql, address: branches.address, phone: branches.phone, licenceNumber: branches.licenceNumber,
      online: branches.online, stockBranchId: branches.stockBranchId, sortOrder: branches.sortOrder, archived: sql<boolean>`${branches.archivedAt} is not null`,
      people: sql<number>`(select count(*) from clinic.employees e where e.branch_id = "clinic"."branches"."id" and e.active)::int`,
      rooms: sql<number>`(select count(*) from clinic.resources r where r.branch_id = "clinic"."branches"."id" and r.archived_at is null)::int`,
      products: sql<number>`(select count(distinct b.item_id) from ${batches} b where b.branch_id = "clinic"."branches"."id" and b.qty_remaining > 0)::int`,
    })
    .from(branches)
    .orderBy(sql`${branches.archivedAt} is not null`, asc(branches.sortOrder), asc(branches.name));
  return rows.map((row) => ({ ...row, main: row.id === MAIN_BRANCH_ID, yours: isMine(session, row.id) }));
}
export type BranchRow = Awaited<ReturnType<typeof listBranches>>[number];

/** Whether the clinics keep their own lists, and whether this person may change it: the owner alone, because it changes what everybody sees. */
export async function readSeparation() {
  const { db, session } = await clinicRead("clinic.manage");
  return { on: await clinicsSeparate(db), mayChange: session.user.isOwner };
}

export async function writeSeparation(on: boolean) {
  return clinicWrite("clinic.manage", (tx, session) => {
    if (!session.user.isOwner) throw new PermissionError("clinic.manage");
    return separateClinics(tx, on, session.user.id);
  }, ({ both }) => ({ action: on ? "clinics_separated" : "clinics_shared", entityType: "settings", after: { separate: on, both } }));
}

/** Every account that signs in, and the clinics each may open. The owner opens them all. */
export async function branchPeople() {
  const { db } = await clinicRead("users.manage");
  const people = await db
    .select({ id: users.id, name: users.fullName, isOwner: users.isOwner })
    .from(users)
    .where(and(eq(users.status, "active"), ne(users.kind, "attendee")))
    .orderBy(asc(users.fullName));
  const map = await branchesOfUsers(db, people.map((p) => p.id));
  return people.map((p) => ({ ...p, branches: p.isOwner ? null : (map.get(p.id) ?? []) }));
}

/** Saves a clinic, and who may open it when a list of people comes with it. */
export async function writeBranch(input: Parameters<typeof saveBranch>[1] & { userIds?: string[] }) {
  const { userIds, ...details } = input;
  return clinicWrite("clinic.manage", async (tx, session) => {
    if (userIds) need(session, "users.manage");
    if (details.id) assertClinics(session, [details.id]);
    const saved = await saveBranch(tx, details);
    const giver = { id: session.user.id, isOwner: session.user.isOwner, branches: [...session.branches.map((b) => b.id), saved.id] };
    // Whoever opens a clinic can go in, or nobody but the owner could finish setting it up.
    if (!details.id && !session.user.isOwner) await setUserBranches(tx, { userId: giver.id, branchIds: giver.branches }, { ...giver, isOwner: true });
    if (userIds) {
      const staff = await tx.select({ id: users.id }).from(users).where(and(eq(users.status, "active"), eq(users.isOwner, false), ne(users.kind, "attendee")));
      const now = await branchesOfUsers(tx, staff.map((p) => p.id));
      for (const { id } of staff) {
        const [had, has] = [now.get(id)!.includes(saved.id), userIds.includes(id)];
        if (had === has || (id === giver.id && !giver.isOwner)) continue;
        await setUserBranches(tx, { userId: id, branchIds: has ? [...now.get(id)!, saved.id] : now.get(id)!.filter((b) => b !== saved.id) }, giver);
      }
    }
    return saved;
  }, (b) => ({
    action: input.id ? "branch_edited" : "branch_added", entityType: "branches", entityId: b.id,
    after: { name: b.name, online: b.online, sharesShelfOf: b.stockBranchId, ...(userIds && { people: userIds }) },
  }));
}

/** The clinics one person may open. */
export async function writeUserBranches(userId: string, branchIds: string[]) {
  await clinicWrite(
    "users.manage",
    (tx, session) => setUserBranches(tx, { userId, branchIds }, { id: session.user.id, isOwner: session.user.isOwner, branches: session.branches.map((b) => b.id) }),
    ({ before, after }) => ({ action: "clinics_given", entityType: "users", entityId: userId, after: { before, after } }),
  );
}

/** The rooms of the clinic that is open. */
/** The rooms of the clinic that is open; `anywhere` is for opening one of them by its address. */
export async function listResources({ anywhere = false }: { anywhere?: boolean } = {}) {
  const { db, session } = await clinicRead("clinic.manage");
  const [rows, linked] = await Promise.all([
    db.select().from(resources).where(anywhere ? mine(session, resources.branchId) : eq(resources.branchId, session.branch.id)).orderBy(sql`${resources.archivedAt} is not null`, asc(resources.sortOrder), asc(resources.name)),
    db.select({ resourceId: serviceResources.resourceId, name: services.name }).from(serviceResources)
      .innerJoin(services, eq(services.id, serviceResources.serviceId)).where(isNull(services.archivedAt)).orderBy(asc(services.name)),
  ]);
  return rows.map((r) => ({ ...r, services: linked.filter((l) => l.resourceId === r.id).map((l) => l.name) }));
}

/* ------------------------------------------------------------------ people */

export async function listEmployees() {
  const { db, session } = await clinicRead(anyOf("clinic.manage", "users.manage"));
  const [people, week, accounts, places] = await Promise.all([
    db
      .select({
        id: clinicEmployees.userId, name: clinicEmployees.displayName, title: clinicEmployees.title,
        active: clinicEmployees.active, onBook: clinicEmployees.onBook, onlineBookable: clinicEmployees.onlineBookable, username: users.username,
        contractor: clinicEmployees.contractor, color: clinicEmployees.color, level: accessLevels.name, isOwner: users.isOwner,
        phone: clinicEmployees.phone, email: clinicEmployees.email, branchId: clinicEmployees.branchId,
      })
      .from(clinicEmployees)
      .innerJoin(users, eq(users.id, clinicEmployees.userId))
      .leftJoin(accessLevelUsers, eq(accessLevelUsers.userId, clinicEmployees.userId))
      .leftJoin(accessLevels, eq(accessLevels.id, accessLevelUsers.levelId))
      .where(staffListedAt(session.branch.id))
      .orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName)),
    db.select().from(clinicShifts),
    db
      .select({ id: users.id, name: users.fullName, username: users.username, level: accessLevels.name })
      .from(users)
      .leftJoin(accessLevelUsers, eq(accessLevelUsers.userId, users.id))
      .leftJoin(accessLevels, eq(accessLevels.id, accessLevelUsers.levelId))
      // Somebody on another clinic's list has a column already: they are let in from their own page.
      .where(and(eq(users.status, "active"), ne(users.kind, "attendee"), sql`not exists (select 1 from clinic.employees e where e.user_id = ${users.id})`))
      .orderBy(asc(users.fullName)),
    allBranches(db),
  ]);
  return {
    /** Named only when there is more than one clinic to belong to. */
    clinics: places.length > 1 ? places.map(({ id, name }) => ({ id, name })) : [],
    employees: people.map((p) => ({ ...p, week: week.filter((w) => w.userId === p.id).sort((a, b) => a.weekday - b.weekday) })),
    /** Accounts with no column on the book yet. */
    candidates: accounts,
  };
}

export async function readEmployee(userId: string) {
  const { session, db } = await clinicRead(anyOf("clinic.manage", "users.manage"));
  await assertMyStaff(db, session, [userId]);
  const [[employee], [account], week, days, offered, places] = await Promise.all([
    db.select().from(clinicEmployees).where(eq(clinicEmployees.userId, userId)),
    db.select({ id: users.id, name: users.fullName, username: users.username, kind: users.kind, isOwner: users.isOwner }).from(users).where(eq(users.id, userId)),
    db.select().from(clinicShifts).where(eq(clinicShifts.userId, userId)).orderBy(asc(clinicShifts.weekday)),
    db.select().from(clinicShiftDays)
      .where(and(eq(clinicShiftDays.userId, userId), gte(clinicShiftDays.day, today())))
      .orderBy(asc(clinicShiftDays.day)),
    db.select({ id: services.id, name: services.name }).from(services).where(and(isNull(services.archivedAt), known(session, services))).orderBy(asc(services.name)),
    allBranches(db),
  ]);
  const access = (await branchesOfUsers(db, [userId])).get(userId)!;
  // An attendance account has a staff page only once somebody put it on the list.
  if (!account || (account.kind === "attendee" && !employee)) throw new ClinicError("employee_not_found");
  return {
    account, employee: employee ?? null, week, days, services: offered,
    /** The clinics to choose from: those of the person looking, and any this one is at already. */
    branches: places.filter((p) => isMine(session, p.id) || p.id === employee?.branchId || week.some((w) => w.branchId === p.id)).map(({ id, name }) => ({ id, name })),
    /** All of them, for who may open which; empty while there is one. */
    places: places.length > 1 ? places.map(({ id, name }) => ({ id, name })) : [], home: employee?.branchId ?? session.branch.id, access, yours: session.branches.map((b) => b.id),
    mayManage: can(session.grant, "clinic.manage"), mayPay: can(session.grant, "clinic.payroll"), // It holds no permission and never signs in here.
    mayAccess: can(session.grant, "users.manage") && account.kind !== "attendee",
  };
}

export async function writeShiftDay(input: Parameters<typeof saveShiftDay>[1]) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      assertClinics(session, [input.branchId]);
      await assertMyStaff(tx, session, [input.userId]);
      return saveShiftDay(tx, input, session.user.id);
    },
    () => ({ action: "shift_day_set", entityType: "employees", entityId: input.userId, after: { day: input.day, hours: input.hours, clinic: input.branchId, reason: input.reason } }),
  );
}

export async function removeShiftDay(userId: string, day: string) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => { await assertMyStaff(tx, session, [userId]); return clearShiftDay(tx, userId, day); },
    () => ({ action: "shift_day_cleared", entityType: "employees", entityId: userId, after: { day } }),
  );
}

/* ------------------------------------------------------- settings and forms */

export async function readClinicSettings() {
  const { db, session } = await clinicRead("clinic.manage");
  return loadSettings(db, session.branch.id);
}

export async function writeClinicSettings(input: ClinicSettingsInput) {
  return clinicWrite(
    "clinic.manage",
    (tx, session) => saveSettings(tx, input, session.user.id, session.branch.id),
    (row) => ({ action: "settings_saved", entityType: "settings", after: row }),
  );
}

/** Forms in use: the builder lists them, and staff pick one to hand over. */
export async function listForms(options: { drafts?: boolean } = {}) {
  const { db, session } = await clinicRead("clinic.view");
  return activeForms(db, session.branch.id, options);
}

export async function writeForm(input: FormInput) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      await assertKnown(tx, session, forms, [input.id], "form_not_found");
      return saveForm(tx, input, session.user.id, session.branch.id);
    },
    (f) => ({ action: input.id ? "form_edited" : "form_added", entityType: "forms", entityId: f.id, after: { name: f.name, questions: f.fields.length } }),
  );
}
