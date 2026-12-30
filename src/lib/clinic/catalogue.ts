import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  clinicEmployees,
  clinicSettings,
  clinicShiftDays,
  clinicShifts,
  forms,
  formServices,
  items,
  packageItems,
  packages,
  resources,
  serviceCategories,
  serviceConsumables,
  serviceEmployees,
  serviceResources,
  services,
  users,
} from "@/db/schema";
import { ClinicError } from "./errors";
import { loadSettings } from "./book";
import {
  FORM_FIELD_TYPES,
  FORM_REQUIREMENTS,
  FORM_TEXT_TYPES,
  type FormField,
  type FormRequirement,
  RULE_LEVELS,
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

export async function saveCategory(
  tx: Database,
  input: { id?: string | null; name: string; color: string; sortOrder?: number },
) {
  const values = { name: named(input.name), color: colour(input.color), sortOrder: input.sortOrder ?? 0 };
  const all = await tx.select({ id: serviceCategories.id, name: serviceCategories.name }).from(serviceCategories);
  if (all.some((c) => c.id !== input.id && c.name.toLowerCase() === values.name.toLowerCase())) {
    throw new ClinicError("name_taken");
  }
  const [row] = input.id
    ? await tx.update(serviceCategories).set(values).where(eq(serviceCategories.id, input.id)).returning()
    : await tx.insert(serviceCategories).values(values).returning();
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
  /** Empty means everybody may do it. */
  employeeIds: string[];
  resourceIds: string[];
  consumables: Array<{ itemId: string; qty: number }>;
};

export async function saveService(tx: Database, input: ServiceInput, actorId: string) {
  const code = named(input.code).toUpperCase();
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 5 || input.durationMinutes > 720) {
    throw new ClinicError("invalid_duration");
  }
  const depositValue = input.depositMode === "none" ? 0 : amount(input.depositValue);
  if (input.depositMode === "percent" && depositValue > 10_000) throw new ClinicError("invalid_deposit");
  const used = await tx.select({ id: services.id, code: services.code }).from(services);
  if (used.some((s) => s.id !== input.id && s.code.toUpperCase() === code)) throw new ClinicError("code_taken");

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
    onlineBookable: input.onlineBookable,
  };
  const [service] = input.id
    ? await tx.update(services).set({ ...values, updatedAt: new Date() }).where(eq(services.id, input.id)).returning()
    : await tx.insert(services).values({ ...values, createdBy: actorId }).returning();
  if (!service) throw new ClinicError("service_not_found");

  await tx.delete(serviceEmployees).where(eq(serviceEmployees.serviceId, service.id));
  await tx.delete(serviceResources).where(eq(serviceResources.serviceId, service.id));
  await tx.delete(serviceConsumables).where(eq(serviceConsumables.serviceId, service.id));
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
    const found = await tx.select({ id: items.id }).from(items).where(inArray(items.id, [...recipe.keys()]));
    if (found.length !== recipe.size) throw new ClinicError("item_not_found");
    await tx
      .insert(serviceConsumables)
      .values([...recipe].map(([itemId, qty]) => ({ serviceId: service.id, itemId, qty })));
  }
  return service;
}

export async function saveResource(
  tx: Database,
  input: { id?: string | null; name: string; kind: "room" | "bed" | "chair" | "machine" },
) {
  const values = { name: named(input.name), kind: input.kind };
  const [row] = input.id
    ? await tx.update(resources).set(values).where(eq(resources.id, input.id)).returning()
    : await tx.insert(resources).values(values).returning();
  if (!row) throw new ClinicError("resource_not_found");
  return row;
}

export async function savePackage(
  tx: Database,
  input: { id?: string | null; name: string; price: number; taxable: boolean; items: Array<{ serviceId: string; qty: number }> },
  actorId: string,
) {
  const contents = new Map<string, number>();
  for (const i of input.items) {
    if (!Number.isInteger(i.qty) || i.qty <= 0) throw new ClinicError("invalid_quantity");
    contents.set(i.serviceId, (contents.get(i.serviceId) ?? 0) + i.qty);
  }
  if (contents.size === 0) throw new ClinicError("package_empty");
  const values = { name: named(input.name), price: amount(input.price), taxable: input.taxable };
  const [row] = input.id
    ? await tx.update(packages).set(values).where(eq(packages.id, input.id)).returning()
    : await tx.insert(packages).values({ ...values, createdBy: actorId }).returning();
  if (!row) throw new ClinicError("package_not_found");
  // What was sold keeps its own copy of the contents, so this changes only
  // what the next buyer gets.
  await tx.delete(packageItems).where(eq(packageItems.packageId, row.id));
  await tx.insert(packageItems).values([...contents].map(([serviceId, qty]) => ({ packageId: row.id, serviceId, qty })));
  return row;
}

/* ------------------------------------------------------------------ people */

export type WeekInput = Array<{ weekday: number; startMinute: number; endMinute: number }>;

export async function saveEmployee(
  tx: Database,
  input: {
    userId: string;
    displayName: string;
    title?: string | null;
    bio?: string | null;
    onlineBookable: boolean;
    active: boolean;
    week: WeekInput;
  },
  actorId: string,
) {
  const [user] = await tx.select({ id: users.id, kind: users.kind }).from(users).where(eq(users.id, input.userId));
  // An attendee account holds no permission and never signs in here.
  if (!user || user.kind === "attendee") throw new ClinicError("employee_not_found");
  for (const day of input.week) {
    if (day.weekday < 1 || day.weekday > 7 || day.startMinute < 0 || day.endMinute > 1440 || day.endMinute <= day.startMinute) {
      throw new ClinicError("invalid_time");
    }
  }
  const values = {
    displayName: named(input.displayName),
    title: input.title?.trim() || null,
    bio: input.bio?.trim() || null,
    onlineBookable: input.onlineBookable,
    active: input.active,
  };
  const [row] = await tx
    .insert(clinicEmployees)
    .values({ userId: input.userId, ...values, createdBy: actorId })
    .onConflictDoUpdate({ target: clinicEmployees.userId, set: { ...values, updatedAt: new Date() } })
    .returning();
  await tx.delete(clinicShifts).where(eq(clinicShifts.userId, input.userId));
  if (input.week.length) {
    await tx.insert(clinicShifts).values(input.week.map((d) => ({ userId: input.userId, ...d })));
  }
  return row;
}

/** One date that differs: other hours, or a day off. Null hours is a day off. */
export async function saveShiftDay(
  tx: Database,
  input: { userId: string; day: string; hours: { start: number; end: number } | null; reason?: string | null },
  actorId: string,
) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(input.day)) throw new ClinicError("invalid_time");
  if (input.hours && (input.hours.start < 0 || input.hours.end > 1440 || input.hours.end <= input.hours.start)) {
    throw new ClinicError("invalid_time");
  }
  const values = {
    startMinute: input.hours?.start ?? null,
    endMinute: input.hours?.end ?? null,
    reason: input.reason?.trim() || null,
    updatedBy: actorId,
    updatedAt: new Date(),
  };
  await tx
    .insert(clinicShiftDays)
    .values({ userId: input.userId, day: input.day, ...values })
    .onConflictDoUpdate({ target: [clinicShiftDays.userId, clinicShiftDays.day], set: values });
}

/** Back to the usual week on that date. */
export async function clearShiftDay(tx: Database, userId: string, day: string) {
  await tx.delete(clinicShiftDays).where(and(eq(clinicShiftDays.userId, userId), eq(clinicShiftDays.day, day)));
}

/* ---------------------------------------------------------------- settings */

export type ClinicSettingsInput = Omit<typeof clinicSettings.$inferInsert, "id" | "updatedBy" | "updatedAt">;

const RULE_COLUMNS = ["ruleOverlap", "ruleNotWorking", "rulePast", "ruleOddHours", "ruleLimitation", "ruleResource"] as const;

/** Reads each setting by name: this arrives as JSON from the settings screen. */
export async function saveSettings(tx: Database, input: ClinicSettingsInput, actorId: string) {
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
  await loadSettings(tx);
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
    .where(eq(clinicSettings.id, 1))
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
};

const NEEDS_OPTIONS = new Set(["single", "multiple", "dropdown"]);

/** Keeps only what a field may hold: this arrives as JSON from the builder. */
export function cleanFields(fields: readonly FormField[]): FormField[] {
  const seen = new Set<string>();
  return fields.map((field) => {
    if (!FORM_FIELD_TYPES.includes(field.type) || !/^[a-z0-9-]{1,40}$/iu.test(field.id) || seen.has(field.id)) {
      throw new ClinicError("form_invalid");
    }
    seen.add(field.id);
    const label = String(field.label ?? "").trim().slice(0, 4000);
    if (!label && field.type !== "separator") throw new ClinicError("form_label_required");
    const options = NEEDS_OPTIONS.has(field.type)
      ? (field.options ?? []).map((o) => String(o).trim()).filter(Boolean)
      : undefined;
    if (options && options.length === 0) throw new ClinicError("form_options_required");
    return {
      id: field.id,
      type: field.type,
      label,
      ...(options ? { options } : {}),
      ...(field.required && !FORM_TEXT_TYPES.includes(field.type) ? { required: true } : {}),
    };
  });
}

export async function saveForm(tx: Database, input: FormInput, actorId: string) {
  if (!FORM_REQUIREMENTS.includes(input.requirement)) throw new ClinicError("form_invalid");
  const fields = cleanFields(input.fields);
  if (fields.length === 0) throw new ClinicError("form_empty");
  const expiresMonths = input.requirement === "expires" ? (input.expiresMonths ?? 0) : null;
  if (expiresMonths != null && (!Number.isInteger(expiresMonths) || expiresMonths < 1 || expiresMonths > 60)) {
    throw new ClinicError("form_expiry_required");
  }
  if (input.requirement !== "none" && input.serviceIds.length === 0) throw new ClinicError("form_services_required");
  const values = {
    name: named(input.name),
    subheading: input.subheading?.trim() || null,
    color: colour(input.color),
    fields,
    requirement: input.requirement,
    expiresMonths,
  };
  const [row] = input.id
    ? await tx.update(forms).set({ ...values, updatedAt: new Date() }).where(eq(forms.id, input.id)).returning()
    : await tx.insert(forms).values({ ...values, createdBy: actorId }).returning();
  if (!row) throw new ClinicError("form_not_found");
  await tx.delete(formServices).where(eq(formServices.formId, row.id));
  const ids = [...new Set(input.serviceIds)];
  if (ids.length) await tx.insert(formServices).values(ids.map((serviceId) => ({ formId: row.id, serviceId })));
  return row;
}

/** The forms in force, each with the services it is asked for. */
export async function activeForms(tx: Database) {
  const [rows, links] = await Promise.all([
    tx.select().from(forms).where(isNull(forms.archivedAt)).orderBy(asc(forms.name)),
    tx.select().from(formServices),
  ]);
  return rows.map((f) => ({ ...f, serviceIds: links.filter((l) => l.formId === f.id).map((l) => l.serviceId) }));
}
