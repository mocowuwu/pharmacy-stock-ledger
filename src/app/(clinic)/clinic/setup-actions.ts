"use server";

import { revalidatePath } from "next/cache";
import { MaintenanceError, resetDemoData } from "@/lib/dal/maintenance";
import { moveDevice, revokeDevice } from "@/lib/dal/offline";
import * as calendar from "@/lib/dal/clinic/calendar";
import * as settings from "@/lib/dal/settings";
import * as users from "@/lib/dal/users";
import { attempt, change } from "./result";

/**
 * The pharmacy's own setup and accounts, from the clinic's screens. Each
 * function asks for its own permission, as it does behind the pharmacy's.
 */

type Args<F extends (...args: never[]) => unknown> = Parameters<F>;

/** What is set here is seen everywhere: menus, receipts, tax fields. */
async function everywhere<T>(run: () => Promise<T>) {
  const result = await attempt(run);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/* ---- Google Calendar */

export async function saveCalendarAction(...args: Args<typeof calendar.saveCalendar>) {
  return everywhere(async () => void (await calendar.saveCalendar(...args)));
}
export async function syncCalendarAction() {
  return attempt(() => calendar.syncCalendarNow());
}

/* ---- the business */
export async function changeSettingsAction(...args: Args<typeof settings.changeSettings>) {
  return everywhere(async () => void (await settings.changeSettings(...args)));
}
export async function addTaxRateAction(...args: Args<typeof settings.addTaxRate>) {
  return everywhere(async () => void (await settings.addTaxRate(...args)));
}
/** Connects and signs in with what is saved. Sends nothing. */
export async function testMailAction() {
  return attempt(async () => {
    const result = await settings.verifyMailSettings();
    return result.ok ? null : result.error.slice(0, 200);
  });
}
export async function clearSampleAction(confirmation: string) {
  return everywhere(async () => {
    try {
      await resetDemoData(String(confirmation));
    } catch (error) {
      if (error instanceof MaintenanceError) throw new settings.SettingsError(error.code);
      throw error;
    }
  });
}

/* ---- accounts and phones */
export async function saveAccountAction(...args: Args<typeof users.updateAccount>) {
  return change(async () => void (await users.updateAccount(...args)));
}
export async function resetPasswordAction(id: string) {
  return change(() => users.resetUserPassword(id));
}
export async function signOutEverywhereAction(id: string) {
  return change(() => users.revokeUserSessions(id));
}
export async function accountStatusAction(id: string, active: boolean) {
  return change(async () => void (await users.setUserStatus(id, active ? "active" : "suspended")));
}
export async function movePhoneAction(id: string, branchId: string) {
  return change(async () => void (await moveDevice(id, branchId)));
}
export async function revokePhoneAction(id: string) {
  return change(async () => void (await revokeDevice(id)));
}
