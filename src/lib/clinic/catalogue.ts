import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  branches,
  clinicEmployees,
  clinicSettings,
  clinicShiftDays,
  clinicShifts,
  clinicTaxes,
  closedDays,
  forms,
  formServices,
  items,
  packageItems,
  packageProducts,
  packages,
  payExceptions,
  resources,
  serviceBranches,
  serviceCategories,
  serviceConsumables,
  serviceEmployees,
  serviceResources,
  services,
  serviceStaffTerms,
  serviceTaxes,
  settings,
  ticketLines,
  tickets,
  users,
} from "@/db/schema";
import { letIn, onlyAt } from "@/lib/branches/access";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { assertListed, clinicsSeparate, listedAt, type Listed } from "@/lib/branches/separate";
import { branchHoldings } from "@/lib/branches/holdings";
import { applyRateBps } from "@/lib/format/money";
import { ClinicError } from "./errors";
import { loadSettings } from "./book";
import { occurrences, type Recurrence } from "./scheduling";
import {
  FORM_FIELD_TYPES,
  FORM_REQUIREMENTS,
  FORM_TEXT_TYPES,
  type FormField,
  type FormRequirement,
  PACKAGE_PRICE_MODES,
  type PackagePriceMode,
  RULE_LEVELS,
  type WeekHours,
} from "./enums";

/** What the clinic offers and who works there: services, rooms, people, forms. */

const colour = (value: string) => {
  if (!/^#[0-9a-fA-F]{6}$/u.test(value)) throw new ClinicError("invalid_color");
  return value.toLowerCase();
};
const named = (value: string) => {
  const name = value.trim();
  if (!name) throw new ClinicError("name_required");
  return name;
};
const amount = (value: number) => {
  if (!Number.isInteger(value) || value < 0) throw new ClinicError("invalid_price");
  return value;
};

/** The clinic whose list a record is on: its own, or the one adding it. */
async function homeOf(tx: Database, table: Listed, id: string | null | undefined, adding: string, code: string): Promise<string> {
  if (!id) return adding;
  const [row] = await tx.select({ branchId: table.branchId }).from(table as typeof services).where(eq(table.id, id));
  if (!row) throw new ClinicError(code);
  return row.branchId as string;
}

export async function saveCategory(
  tx: Database,
  input: { id?: string | null; name: string; color: string; sortOrder?: number },
  branchId: string = MAIN_BRANCH_ID,
) {
  const home = await homeOf(tx, serviceCategories, input.id, branchId, "category_not_found");
  const values = { name: named(input.name), color: colour(input.color), sortOrder: input.sortOrder ?? 0 };
  const all = await tx.select({ id: serviceCategories.id, name: serviceCategories.name }).from(serviceCategories).where(listedAt(serviceCategories, home));
  const before = all.find((c) => c.id === input.id)?.name.toLowerCase();
  if (values.name.toLowerCase() !== before && all.some((c) => c.id !== input.id && c.name.toLowerCase() === values.name.toLowerCase())) {
    throw new ClinicError("name_taken");
  }
  const [row] = input.id
    ? await tx.update(serviceCategories).set(values).where(eq(serviceCategories.id, input.id)).returning()
    : await tx.insert(serviceCategories).values({ ...values, branchId }).returning();
  if (!row) throw new ClinicError("category_not_found");
  return row;
}

export type ServiceInput = {
  id?: string | null;
  code: string;
  name: string;
  clientDescription?: string | null;
  categoryId: string;
  price: number;
  durationMinutes: number;
  taxable: boolean;
  depositMode: "none" | "percent" | "fixed";
  /** Percent as basis points, fixed as rupiah. */
  depositValue: number;
  onlineBookable: boolean;
  /** Over how many days it runs. More than one is booked by staff only. */
  days?: number;
  /** Held by video: booking it makes the call's link. */
  video?: boolean;
  /** Empty means everybody may do it. */
  employeeIds: string[];
  resourceIds: string[];
  consumables: Array<{ itemId: string; qty: number }>;
  /** Minutes hands-on first, then minutes the person is free while it works. */
  setupMinutes?: number;
  processingMinutes?: number;
  color?: string | null;
  backbar?: number;
  backbarAfter?: boolean;
  bonus?: number;
  prepaidOffers?: Array<{ qty: number; price: number }>;
  /** What differs when a particular person does it. */
  terms?: Array<{ userId: string; price: number | null; durationMinutes: number | null; backbar: number | null }>;
  taxIds?: string[];
  /** The only clinics that do it. Empty is every one; left out, it stays as it is. */
  branchIds?: string[];
  /** Commission on this service for everybody, instead of their own rate. */
  commission?: { percent: boolean; value: number } | null;
};

const minutesIn = (n: number, min: number, max: number) => {
  if (!Number.isInteger(n) || n < min || n > max) throw new ClinicError("invalid_duration");
  return n;
};
const maybeColour = (value: string | null | undefined) => (value ? colour(value) : null);

export async function saveService(tx: Database, input: ServiceInput, actorId: string, branchId: string = MAIN_BRANCH_ID) {
  const code = named(input.code).toUpperCase();
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 5 || input.durationMinutes > 720) {
    throw new ClinicError("invalid_duration");
  }
  const depositValue = input.depositMode === "none" ? 0 : amount(input.depositValue);
  if (input.depositMode === "percent" && depositValue > 10_000) throw new ClinicError("invalid_deposit");
  const home = await homeOf(tx, services, input.id, branchId, "service_not_found");
  const used = await tx.select({ id: services.id, code: services.code }).from(services).where(listedAt(services, home));
  // Its own code may stay, even where two lists that became one both have it.
  const kept = used.some((s) => s.id === input.id && s.code.toUpperCase() === code);
  if (!kept && used.some((s) => s.id !== input.id && s.code.toUpperCase() === code)) throw new ClinicError("code_taken");
  await assertListed(tx, serviceCategories, [input.categoryId], home, "category_not_found");

  const values = {
    code,
    name: named(input.name),
    clientDescription: input.clientDescription?.trim() || null,
    categoryId: input.categoryId,
    price: amount(input.price),
    durationMinutes: input.durationMinutes,
    taxable: input.taxable,
    depositMode: input.depositMode,
    depositValue,
    days: minutesIn(input.days ?? 1, 1, 30),
    onlineBookable: input.onlineBookable && (input.days ?? 1) === 1,
    video: input.video ?? false,
    setupMinutes: minutesIn(input.setupMinutes ?? 0, 0, input.durationMinutes),
    processingMinutes: minutesIn(input.processingMinutes ?? 0, 0, input.durationMinutes - (input.setupMinutes ?? 0)),
    color: maybeColour(input.color),
    backbar: amount(input.backbar ?? 0),
    backbarAfter: input.backbarAfter ?? false,
    bonus: amount(input.bonus ?? 0),
    prepaidOffers: (input.prepaidOffers ?? []).slice(0, 10).map((o) => {
      if (!Number.isInteger(o.qty) || o.qty < 1 || o.qty > 1000) throw new ClinicError("invalid_quantity");
      return { qty: o.qty, price: amount(o.price) };
    }),
  };
  const [service] = input.id
    ? await tx.update(services).set({ ...values, updatedAt: new Date() }).where(eq(services.id, input.id)).returning()
    : await tx.insert(services).values({ ...values, branchId, createdBy: actorId }).returning();
  if (!service) throw new ClinicError("service_not_found");

  await tx.delete(serviceEmployees).where(eq(serviceEmployees.serviceId, service.id));
  await tx.delete(serviceResources).where(eq(serviceResources.serviceId, service.id));
  await tx.delete(serviceConsumables).where(eq(serviceConsumables.serviceId, service.id));
  if (input.terms) {
    await tx.delete(serviceStaffTerms).where(eq(serviceStaffTerms.serviceId, service.id));
    const terms = input.terms.filter((x) => x.price != null || x.durationMinutes != null || x.backbar != null);
    if (terms.length) {
      await tx.insert(serviceStaffTerms).values(terms.map((x) => ({
        serviceId: service.id, userId: x.userId,
        price: x.price == null ? null : amount(x.price),
        durationMinutes: x.durationMinutes == null ? null : minutesIn(x.durationMinutes, 5, 720),
        backbar: x.backbar == null ? null : amount(x.backbar),
      })));
    }
  }
  if (input.taxIds) {
    await assertListed(tx, clinicTaxes, input.taxIds, branchId, "tax_not_found");
    // Only this clinic's: a service two separate clinics both do is taxed by each as it says.
    await tx.delete(serviceTaxes).where(and(eq(serviceTaxes.serviceId, service.id), inArray(serviceTaxes.taxId, tx.select({ id: clinicTaxes.id }).from(clinicTaxes).where(listedAt(clinicTaxes, branchId)))));
    if (input.taxIds.length) await tx.insert(serviceTaxes).values([...new Set(input.taxIds)].map((taxId) => ({ serviceId: service.id, taxId })));
  }
  if (input.branchIds) {
    await tx.delete(serviceBranches).where(eq(serviceBranches.serviceId, service.id));
    if (input.branchIds.length) await tx.insert(serviceBranches).values([...new Set(input.branchIds)].map((branchId) => ({ serviceId: service.id, branchId })));
  }
  if (input.commission !== undefined) {
    await tx.delete(payExceptions).where(and(isNull(payExceptions.userId), eq(payExceptions.serviceId, service.id)));
    if (input.commission) {
      const { percent, value } = input.commission;
      if (percent && amount(value) > 10_000) throw new ClinicError("invalid_percent");
      await tx.insert(payExceptions).values({ serviceId: service.id, percent, value: amount(value) });
    }
  }
  const people = [...new Set(input.employeeIds)];
  const rooms = [...new Set(input.resourceIds)];
  if (people.length) {
    await tx.insert(serviceEmployees).values(people.map((userId) => ({ serviceId: service.id, userId })));
  }
  if (rooms.length) {
    await tx.insert(serviceResources).values(rooms.map((resourceId) => ({ serviceId: service.id, resourceId })));
  }
  const recipe = new Map<string, number>();
  for (const c of input.consumables) {
    if (!Number.isInteger(c.qty) || c.qty <= 0) throw new ClinicError("invalid_quantity");
    recipe.set(c.itemId, (recipe.get(c.itemId) ?? 0) + c.qty);
  }
  if (recipe.size) {
    await assertListed(tx, items, [...recipe.keys()], home, "item_not_found");
    await tx
      .insert(serviceConsumables)
      .values([...recipe].map(([itemId, qty]) => ({ serviceId: service.id, itemId, qty })));
  }
  return service;
}

/** Opening hours by weekday. A weekday that is left out is closed. */
export function weekHours(hours: WeekHours): WeekHours {
  const kept: WeekHours = {};
  for (const [day, on] of Object.entries(hours)) {
    if (!/^[1-7]$/u.test(day) || !on) continue;
    checkHours({ startMinute: on.start, endMinute: on.end });
    kept[day] = { start: on.start, end: on.end };
  }
  return kept;
}
const position = (n: number) => {
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new ClinicError("invalid_quantity");
  return n;
};

export async function saveResource(
  tx: Database,
  input: {
    id?: string | null; name: string; kind: "room" | "bed" | "chair" | "machine";
    category?: string | null; hours?: WeekHours | null; sortOrder?: number;
    /** Which clinic it is in. Left out, a room already there stays. */
    branchId?: string;
  },
) {
  const values = {
    name: named(input.name), kind: input.kind,
    ...(input.category !== undefined && { category: input.category?.trim().slice(0, 80) || null }),
    ...(input.hours !== undefined && { hours: input.hours && weekHours(input.hours) }),
    ...(input.sortOrder !== undefined && { sortOrder: position(input.sortOrder) }),
    ...(input.branchId && { branchId: input.branchId }),
  };
  if (!input.id && !input.branchId) throw new ClinicError("branch_not_found");
  if (input.id && input.branchId) {
    const [before] = await tx.select({ branchId: resources.branchId }).from(resources).where(eq(resources.id, input.id)).for("update");
    // Visits already booked into it are at the clinic it would be leaving.
    if (before && before.branchId !== input.branchId) {
      const [due] = await tx
        .select({ n: sql<number>`count(distinct ${tickets.id})::int` })
        .from(ticketLines)
        .innerJoin(tickets, eq(tickets.id, ticketLines.ticketId))
        .where(and(eq(ticketLines.resourceId, input.id), inArray(tickets.status, ["requested", "scheduled", "checked_in"])));
      if (due.n > 0) throw new ClinicError("room_has_visits", { visits: due.n });
    }
  }
  const [row] = input.id
    ? await tx.update(resources).set(values).where(eq(resources.id, input.id)).returning()
    : await tx.insert(resources).values(values).returning();
  if (!row) throw new ClinicError("resource_not_found");
  return row;
}

export type BranchInput = {
  id?: string | null;
  /** May be left blank on the main clinic, which then goes by the business's name. */
  name: string;
  address?: string | null;
  phone?: string | null;
  licenceNumber?: string | null;
  /** Offered on the booking page. */
  online?: boolean;
  /** The clinic whose shelf it sells from; null is its own. */
  stockBranchId?: string | null;
  sortOrder?: number;
};

/** One of the business's clinics. */
export async function saveBranch(tx: Database, input: BranchInput) {
  const main = input.id === MAIN_BRANCH_ID;
  const values = {
    name: main ? input.name.trim() : named(input.name),
    address: input.address?.trim().slice(0, 300) || null, phone: input.phone?.trim().slice(0, 40) || null,
    ...(input.licenceNumber !== undefined && { licenceNumber: input.licenceNumber?.trim().slice(0, 80) || null }),
    ...(input.online !== undefined && { online: input.online }),
    ...(input.sortOrder !== undefined && { sortOrder: position(input.sortOrder) }),
  };
  // Every clinic, one after the other: a shelf must not be shared and given up at once.
  const all = await tx.select().from(branches).orderBy(asc(branches.id)).for("update");
  const [business] = await tx.select({ name: settings.businessName }).from(settings).where(eq(settings.id, 1));
  const calledNow = (b: { id: string; name: string }) => (b.name || (b.id === MAIN_BRANCH_ID ? business?.name ?? "" : "")).toLowerCase();
  if (all.some((b) => b.id !== input.id && !b.archivedAt && calledNow(b) === values.name.toLowerCase())) throw new ClinicError("name_taken");
  const before = all.find((b) => b.id === input.id);
  if (input.id && !before) throw new ClinicError("not_found");
  const shelf = input.stockBranchId === undefined ? (before?.stockBranchId ?? null) : (input.stockBranchId || null);
  if (shelf !== (before?.stockBranchId ?? null)) await mayShareShelf(tx, input.id ?? null, shelf, all);
  const [row] = input.id
    ? await tx.update(branches).set({ ...values, stockBranchId: shelf }).where(eq(branches.id, input.id)).returning()
    : await tx.insert(branches).values({ ...values, stockBranchId: shelf }).returning();
  return row;
}

/**
 * Whether a clinic may start selling from another's shelf. What stands on its
 * own would be out of everybody's reach, and a shelf shared with somebody who
 * shares it themselves is a chain nobody can follow at the till.
 */
async function mayShareShelf(tx: Database, id: string | null, shelf: string | null, all: Array<typeof branches.$inferSelect>) {
  // Deliveries on their way arrive on the shelf it has now.
  if (id && (await branchHoldings(tx, id)).transfers > 0) throw new ClinicError("branch_has_transfers");
  if (shelf == null) return;
  // Two lists of products cannot stand on one shelf.
  if (await clinicsSeparate(tx)) throw new ClinicError("shelf_while_separate");
  if (id === MAIN_BRANCH_ID) throw new ClinicError("main_own_shelf");
  const target = all.find((b) => b.id === shelf);
  if (!target || target.archivedAt || shelf === id) throw new ClinicError("branch_not_found");
  if (target.stockBranchId) throw new ClinicError("shelf_is_shared");
  if (!id) return;
  if (all.some((b) => b.stockBranchId === id && !b.archivedAt)) throw new ClinicError("shelf_in_use");
  const { stock, counts } = await branchHoldings(tx, id);
  if (stock > 0) throw new ClinicError("branch_has_stock", { batches: stock });
  if (counts > 0) throw new ClinicError("branch_has_count");
}

/** Takes a clinic back into use. A shelf it shared may have gone meanwhile; it then has its own again. */
export async function restoreBranch(tx: Database, id: string) {
  const all = await tx.select().from(branches).orderBy(asc(branches.id)).for("update");
  const row = all.find((b) => b.id === id);
  if (!row) throw new ClinicError("not_found");
  const [business] = await tx.select({ name: settings.businessName }).from(settings).where(eq(settings.id, 1));
  const shown = (b: { id: string; name: string }) => (b.name || (b.id === MAIN_BRANCH_ID ? business?.name ?? "" : "")).toLowerCase();
  if (all.some((b) => b.id !== id && !b.archivedAt && shown(b) === row.name.toLowerCase())) throw new ClinicError("name_taken");
  const shelf = all.find((b) => b.id === row.stockBranchId);
  const stands = shelf != null && !shelf.archivedAt && shelf.stockBranchId == null;
  await tx.update(branches).set({ archivedAt: null, stockBranchId: stands ? shelf.id : null }).where(eq(branches.id, id));
  return { id };
}

/** Puts a clinic away. Nothing and nobody may be left behind in it. */
export async function archiveBranch(tx: Database, id: string) {
  if (id === MAIN_BRANCH_ID) throw new ClinicError("main_stays");
  const all = await tx.select().from(branches).orderBy(asc(branches.id)).for("update");
  if (!all.some((b) => b.id === id)) throw new ClinicError("not_found");
  const [staff, rooms, alone, holds] = [
    await tx.$count(clinicEmployees, and(eq(clinicEmployees.branchId, id), eq(clinicEmployees.active, true))),
    await tx.$count(resources, and(eq(resources.branchId, id), isNull(resources.archivedAt))),
    await onlyAt(tx, id),
    await branchHoldings(tx, id),
  ];
  const people = Math.max(staff, alone);
  if (people + rooms > 0) throw new ClinicError("branch_in_use", { people, rooms });
  if (all.some((b) => b.stockBranchId === id && !b.archivedAt)) throw new ClinicError("shelf_in_use");
  if (holds.stock > 0) throw new ClinicError("branch_has_stock", { batches: holds.stock });
  if (holds.counts > 0) throw new ClinicError("branch_has_count");
  if (holds.transfers > 0) throw new ClinicError("branch_has_transfers");
  if (holds.visits > 0) throw new ClinicError("branch_has_visits", { visits: holds.visits });
  await tx.update(branches).set({ archivedAt: new Date() }).where(eq(branches.id, id));
  return { id };
}

export type PackageInput = {
  id?: string | null;
  name: string;
  category?: string | null;
  priceMode?: PackagePriceMode;
  price: number;
  discountBps?: number;
  taxable: boolean;
  autoRedeem?: boolean;
  items: Array<{ serviceId: string; qty: number }>;
  products?: Array<{ itemId: string; qty: number }>;
};

export async function savePackage(tx: Database, input: PackageInput, actorId: string, branchId: string = MAIN_BRANCH_ID) {
  const count = (list: Array<{ id: string; qty: number }>) => {
    const contents = new Map<string, number>();
    for (const i of list) {
      if (!Number.isInteger(i.qty) || i.qty <= 0) throw new ClinicError("invalid_quantity");
      contents.set(i.id, (contents.get(i.id) ?? 0) + i.qty);
    }
    return contents;
  };
  const visits = count(input.items.map((i) => ({ id: i.serviceId, qty: i.qty })));
  const products = count((input.products ?? []).map((i) => ({ id: i.itemId, qty: i.qty })));
  if (visits.size + products.size === 0) throw new ClinicError("package_empty");
  const priceMode = input.priceMode ?? "fixed";
  const discountBps = priceMode === "percent" ? (input.discountBps ?? 0) : 0;
  if (!PACKAGE_PRICE_MODES.includes(priceMode)) throw new ClinicError("invalid_setting");
  if (!Number.isInteger(discountBps) || discountBps < 0 || discountBps > 10_000) throw new ClinicError("invalid_discount");
  const values = {
    name: named(input.name), category: input.category?.trim() || null, priceMode, discountBps,
    price: priceMode === "fixed" ? amount(input.price) : 0, taxable: input.taxable,
    // Only a visit can be used on the day; a product is simply handed over.
    autoRedeem: (input.autoRedeem ?? false) && visits.size > 0,
  };
  const home = await homeOf(tx, packages, input.id, branchId, "package_not_found");
  await assertListed(tx, services, [...visits.keys()], home, "service_not_found");
  await assertListed(tx, items, [...products.keys()], home, "item_not_found");
  const [row] = input.id
    ? await tx.update(packages).set(values).where(eq(packages.id, input.id)).returning()
    : await tx.insert(packages).values({ ...values, branchId, createdBy: actorId }).returning();
  if (!row) throw new ClinicError("package_not_found");
  // What was sold keeps its own copy of the contents, so this changes only
  // what the next buyer gets.
  await tx.delete(packageItems).where(eq(packageItems.packageId, row.id));
  await tx.delete(packageProducts).where(eq(packageProducts.packageId, row.id));
  if (visits.size > 0) {
    await tx.insert(packageItems).values([...visits].map(([serviceId, qty]) => ({ packageId: row.id, serviceId, qty })));
  }
  if (products.size > 0) {
    await tx.insert(packageProducts).values([...products].map(([itemId, qty]) => ({ packageId: row.id, itemId, qty })));
  }
  return { ...row, price: await priceOfPackage(tx, row) };
}

/** What everything inside a package costs bought one at a time. */
export async function contentsPrice(tx: Database, packageId: string): Promise<number> {
  const [visits] = await tx
    .select({ sum: sql<string>`coalesce(sum(${packageItems.qty} * ${services.price}), 0)` })
    .from(packageItems)
    .innerJoin(services, eq(services.id, packageItems.serviceId))
    .where(eq(packageItems.packageId, packageId));
  const [products] = await tx
    .select({ sum: sql<string>`coalesce(sum(${packageProducts.qty} * ${items.defaultPrice}), 0)` })
    .from(packageProducts)
    .innerJoin(items, eq(items.id, packageProducts.itemId))
    .where(eq(packageProducts.packageId, packageId));
  return Number(visits.sum) + Number(products.sum);
}

/** Its price today: its own, or whatever its contents come to now. */
export async function priceOfPackage(
  tx: Database,
  pack: { id: string; priceMode: PackagePriceMode; price: number; discountBps: number },
): Promise<number> {
  if (pack.priceMode === "fixed") return pack.price;
  const full = await contentsPrice(tx, pack.id);
  return full - applyRateBps(full, pack.priceMode === "percent" ? pack.discountBps : 0);
}

/* ------------------------------------------------------------------ people */

export type WeekInput = Array<{
  weekday: number; startMinute: number; endMinute: number; breakStart?: number | null; breakEnd?: number | null;
  /** Which clinic they are at that day. Null is the one they belong to. */
  branchId?: string | null;
}>;

export type EmployeeInput = {
  userId: string;
  displayName: string;
  title?: string | null;
  bio?: string | null;
  onlineBookable: boolean;
  active: boolean;
  /** Left out, the usual week stays as it is; somebody new gets Monday to Friday. */
  week?: WeekInput;
  /** Left out, whatever is stored stays. */
  details?: {
    onBook: boolean;
    /** Among the team on the website and the tablet. */
    onSite: boolean;
    contractor: boolean;
    color: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
    birthday: string | null;
    hiredOn: string | null;
    leftOn: string | null;
    notifyEmail: boolean;
    /** The only services they do; null is every one. */
    services: string[] | null;
    /** The clinic they belong to. */
    branchId: string;
    sortOrder: number;
  };
};

type Hours = { startMinute: number; endMinute: number; breakStart?: number | null; breakEnd?: number | null };
function checkHours(h: Hours) {
  const inside = (n: number) => Number.isInteger(n) && n >= 0 && n <= 1440;
  if (!inside(h.startMinute) || !inside(h.endMinute) || h.endMinute <= h.startMinute) throw new ClinicError("invalid_time");
  if ((h.breakStart == null) !== (h.breakEnd == null)) throw new ClinicError("invalid_break");
  if (h.breakStart != null && !(h.breakStart >= h.startMinute && h.breakEnd! > h.breakStart && h.breakEnd! <= h.endMinute)) {
    throw new ClinicError("invalid_break");
  }
}

export async function saveEmployee(tx: Database, input: EmployeeInput, actorId: string) {
  const [user] = await tx.select({ id: users.id, kind: users.kind }).from(users).where(eq(users.id, input.userId));
  // An attendance account is put on the staff list from attendance, never from here.
  if (!user || (user.kind === "attendee" && (await tx.$count(clinicEmployees, eq(clinicEmployees.userId, input.userId))) === 0)) throw new ClinicError("employee_not_found");
  const d = input.details;
  const day = (value: string | null) => {
    if (!value) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw new ClinicError("invalid_date");
    return value;
  };
  if (d?.hiredOn && d.leftOn && d.leftOn < d.hiredOn) throw new ClinicError("invalid_date");
  if (d?.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(d.email.trim())) throw new ClinicError("invalid_email");
  if (d?.notifyEmail && !d.email?.trim()) throw new ClinicError("invalid_email");
  const values = {
    displayName: named(input.displayName),
    title: input.title?.trim() || null,
    bio: input.bio?.trim() || null,
    onlineBookable: input.onlineBookable,
    active: input.active,
    ...(d && {
      onBook: d.onBook, onSite: d.onSite, contractor: d.contractor, color: maybeColour(d.color), email: d.email?.trim() || null, phone: d.phone?.trim() || null,
      address: d.address?.trim() || null, birthday: day(d.birthday), hiredOn: day(d.hiredOn), leftOn: day(d.leftOn), notifyEmail: d.notifyEmail,
      services: d.services ? [...new Set(d.services)] : null, branchId: d.branchId, sortOrder: Math.trunc(d.sortOrder) || 0,
    }),
  };
  const known = await tx.$count(clinicEmployees, eq(clinicEmployees.userId, input.userId));
  if (d) await mustBeOpen(tx, [d.branchId]);
  const [row] = await tx
    .insert(clinicEmployees)
    .values({ userId: input.userId, ...values, createdBy: actorId })
    .onConflictDoUpdate({ target: clinicEmployees.userId, set: { ...values, updatedAt: new Date() } })
    .returning();
  const week = input.week ?? (known ? null : [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })));
  // Working somewhere needs the door open; it never closes another one.
  await letIn(tx, input.userId, row.branchId, !known);
  if (week) await saveWeek(tx, input.userId, week);
  return row;
}

async function mustBeOpen(tx: Database, ids: ReadonlyArray<string | null | undefined>) {
  const wanted = [...new Set(ids.filter((id): id is string => id != null))];
  if (wanted.length === 0) return;
  const open = await tx.$count(branches, and(inArray(branches.id, wanted), isNull(branches.archivedAt)));
  if (open !== wanted.length) throw new ClinicError("branch_not_found");
}

/** The hours somebody usually works. */
export async function saveWeek(tx: Database, userId: string, week: WeekInput) {
  if (new Set(week.map((d) => d.weekday)).size !== week.length) throw new ClinicError("invalid_time");
  for (const day of week) {
    if (!Number.isInteger(day.weekday) || day.weekday < 1 || day.weekday > 7) throw new ClinicError("invalid_time");
    checkHours(day);
  }
  await tx.delete(clinicShifts).where(eq(clinicShifts.userId, userId));
  const places = [...new Set(week.map((w) => w.branchId).filter((id): id is string => Boolean(id)))];
  await mustBeOpen(tx, places);
  for (const id of places) await letIn(tx, userId, id);
  if (week.length) await tx.insert(clinicShifts).values(week.map((w) => ({ ...w, userId, branchId: w.branchId || null })));
}

/** Visits still to come that only this person was going to do. */
export async function futureVisits(tx: Database, userId: string) {
  return tx
    .select({
      id: tickets.id, number: tickets.ticketNumber, startsAt: tickets.startsAt,
      shared: sql<boolean>`exists (select 1 from clinic.ticket_lines l where l.ticket_id = "clinic"."tickets"."id" and l.kind = 'service' and l.employee_id <> ${userId})`,
    })
    .from(tickets)
    .where(
      and(
        inArray(tickets.status, ["requested", "scheduled"]),
        gt(tickets.startsAt, new Date()),
        sql`exists (select 1 from clinic.ticket_lines l where l.ticket_id = "clinic"."tickets"."id" and l.kind = 'service' and l.employee_id = ${userId})`,
      ),
    )
    .orderBy(asc(tickets.startsAt));
}

export type ShiftDayInput = {
  userId: string;
  day: string;
  /** Null is a day off. */
  hours: { start: number; end: number; breakStart?: number | null; breakEnd?: number | null } | null;
  /** Which clinic they are at that day. Null is the one they belong to. */
  branchId?: string | null;
  reason?: string | null;
  /** The same on later dates too, one row each, so any one can be changed alone. */
  recurrence?: Recurrence | null;
};

/** One date that differs: other hours, or a day off. Null hours is a day off. */
export async function saveShiftDay(tx: Database, input: ShiftDayInput, actorId: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(input.day)) throw new ClinicError("invalid_time");
  const hours = input.hours && {
    startMinute: input.hours.start, endMinute: input.hours.end, breakStart: input.hours.breakStart ?? null, breakEnd: input.hours.breakEnd ?? null,
  };
  if (hours) checkHours(hours);
  const days = input.recurrence ? occurrences(input.day, input.recurrence) : [input.day];
  if (days.length === 0) throw new ClinicError("recurrence_empty");
  const place = hours ? input.branchId || null : null;
  await mustBeOpen(tx, [place]);
  if (place) await letIn(tx, input.userId, place);
  const values = {
    ...(hours ?? { startMinute: null, endMinute: null, breakStart: null, breakEnd: null }),
    branchId: place,
    reason: input.reason?.trim() || null,
    updatedBy: actorId,
    updatedAt: new Date(),
  };
  for (const day of days) {
    await tx
      .insert(clinicShiftDays)
      .values({ userId: input.userId, day, ...values })
      .onConflictDoUpdate({ target: [clinicShiftDays.userId, clinicShiftDays.day], set: values });
  }
  return days.length;
}

/** Whole clinics shut on a date, or open again. */
export async function setClosedDay(tx: Database, input: { day: string; closed: boolean; reason?: string | null; branchIds: readonly string[] }, actorId: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(input.day)) throw new ClinicError("invalid_date");
  const ids = [...new Set(input.branchIds)];
  if (ids.length === 0) throw new ClinicError("branch_not_found");
  if (!input.closed) {
    await tx.delete(closedDays).where(and(eq(closedDays.day, input.day), inArray(closedDays.branchId, ids)));
    return;
  }
  const reason = input.reason?.trim().slice(0, 200) || null;
  await tx.insert(closedDays).values(ids.map((branchId) => ({ day: input.day, branchId, reason, createdBy: actorId })))
    .onConflictDoUpdate({ target: [closedDays.day, closedDays.branchId], set: { reason } });
}

/** Back to the usual week on that date. */
export async function clearShiftDay(tx: Database, userId: string, day: string) {
  await tx.delete(clinicShiftDays).where(and(eq(clinicShiftDays.userId, userId), eq(clinicShiftDays.day, day)));
}

/* ---------------------------------------------------------------- settings */

export type ClinicSettingsInput = Omit<typeof clinicSettings.$inferInsert, "branchId" | "updatedBy" | "updatedAt">;

const RULE_COLUMNS = ["ruleOverlap", "ruleNotWorking", "rulePast", "ruleOddHours", "ruleLimitation", "ruleResource"] as const;

/** Reads each setting by name: this arrives as JSON from the settings screen. */
export async function saveSettings(tx: Database, input: ClinicSettingsInput, actorId: string, branchId: string) {
  const whole = (value: number | undefined, min: number, max: number) => {
    if (!Number.isInteger(value) || value! < min || value! > max) throw new ClinicError("invalid_setting");
    return value!;
  };
  const dayStart = whole(input.dayStart, 0, 1440);
  const dayEnd = whole(input.dayEnd, 0, 1440);
  if (dayEnd <= dayStart) throw new ClinicError("invalid_time");
  const rules = Object.fromEntries(
    RULE_COLUMNS.map((key) => {
      const level = input[key];
      if (!level || !RULE_LEVELS.includes(level)) throw new ClinicError("invalid_setting");
      return [key, level];
    }),
  );
  const { branchId: whose } = await loadSettings(tx, branchId);
  const [row] = await tx
    .update(clinicSettings)
    .set({
      ...rules,
      dayStart,
      dayEnd,
      slotMinutes: whole(input.slotMinutes, 5, 60),
      appointmentTypes: [...new Set((input.appointmentTypes ?? []).map((s) => String(s).trim().slice(0, 60)).filter(Boolean))].slice(0, 30),
      onlineEnabled: input.onlineEnabled === true,
      onlineApproval: input.onlineApproval !== false,
      onlineShowPrices: input.onlineShowPrices !== false,
      onlineMinNoticeHours: whole(input.onlineMinNoticeHours, 0, 720),
      onlineMaxDays: whole(input.onlineMaxDays, 1, 365),
      onlineIntervalMinutes: whole(input.onlineIntervalMinutes, 5, 240),
      onlinePolicy: input.onlinePolicy?.trim().slice(0, 4000) || null,
      updatedBy: actorId,
      updatedAt: new Date(),
    })
    .where(eq(clinicSettings.branchId, whose))
    .returning();
  return row;
}

/* ------------------------------------------------------------------- forms */

export type FormInput = {
  id?: string | null;
  name: string;
  subheading?: string | null;
  color: string;
  fields: FormField[];
  requirement: FormRequirement;
  expiresMonths?: number | null;
  serviceIds: string[];
  /** Sent by itself to whoever books a service that needs it. */
  autoSend?: boolean;
  showLogo?: boolean;
  /** Kept as it is, half written: not offered, not asked for. */
  draft?: boolean;
};

const NEEDS_OPTIONS = new Set(["single", "multiple", "dropdown"]);

/** Keeps only what a field may hold: this arrives as JSON from the builder. */
export function cleanFields(fields: readonly FormField[], draft = false): FormField[] {
  const seen = new Set<string>();
  return fields.map((field) => {
    if (!FORM_FIELD_TYPES.includes(field.type) || !/^[a-z0-9-]{1,40}$/iu.test(field.id) || seen.has(field.id)) {
      throw new ClinicError("form_invalid");
    }
    seen.add(field.id);
    const label = String(field.label ?? "").trim().slice(0, 4000);
    if (!label && field.type !== "separator" && !draft) throw new ClinicError("form_label_required");
    const options = NEEDS_OPTIONS.has(field.type)
      ? (field.options ?? []).map((o) => String(o).trim()).filter(Boolean)
      : undefined;
    if (options && options.length === 0 && !draft) throw new ClinicError("form_options_required");
    return {
      id: field.id,
      type: field.type,
      label,
      ...(options ? { options } : {}),
      ...(field.required && !FORM_TEXT_TYPES.includes(field.type) ? { required: true } : {}),
    };
  });
}

export async function saveForm(tx: Database, input: FormInput, actorId: string, branchId: string = MAIN_BRANCH_ID) {
  if (!FORM_REQUIREMENTS.includes(input.requirement)) throw new ClinicError("form_invalid");
  const draft = input.draft === true;
  const fields = cleanFields(input.fields, draft);
  if (fields.length === 0 && !draft) throw new ClinicError("form_empty");
  const expiresMonths = input.requirement === "expires" ? (input.expiresMonths ?? 0) : null;
  if (expiresMonths != null && (!Number.isInteger(expiresMonths) || expiresMonths < 1 || expiresMonths > 60)) {
    throw new ClinicError("form_expiry_required");
  }
  if (input.requirement !== "none" && input.serviceIds.length === 0 && !draft) throw new ClinicError("form_services_required");
  const values = {
    name: named(input.name),
    subheading: input.subheading?.trim() || null,
    color: colour(input.color),
    fields,
    requirement: input.requirement,
    expiresMonths,
    autoSend: input.autoSend === true && input.requirement !== "none",
    showLogo: input.showLogo === true,
    draft,
  };
  const home = await homeOf(tx, forms, input.id, branchId, "form_not_found");
  await assertListed(tx, services, input.serviceIds, home, "service_not_found");
  const [row] = input.id
    ? await tx.update(forms).set({ ...values, updatedAt: new Date() }).where(eq(forms.id, input.id)).returning()
    : await tx.insert(forms).values({ ...values, branchId, createdBy: actorId }).returning();
  if (!row) throw new ClinicError("form_not_found");
  await tx.delete(formServices).where(eq(formServices.formId, row.id));
  const ids = [...new Set(input.serviceIds)];
  if (ids.length) await tx.insert(formServices).values(ids.map((serviceId) => ({ formId: row.id, serviceId })));
  return row;
}

/** A clinic's forms in force, each with the services it is asked for. Drafts only for whoever is writing them. */
export async function activeForms(tx: Database, branchId: string, options: { drafts?: boolean } = {}) {
  const [rows, links] = await Promise.all([
    tx.select().from(forms).where(and(isNull(forms.archivedAt), listedAt(forms, branchId), options.drafts ? undefined : eq(forms.draft, false))).orderBy(asc(forms.name)),
    tx.select().from(formServices),
  ]);
  return rows.map((f) => ({ ...f, serviceIds: links.filter((l) => l.formId === f.id).map((l) => l.serviceId) }));
}
