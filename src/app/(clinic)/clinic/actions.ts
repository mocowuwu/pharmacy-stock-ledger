"use server";

import { revalidatePath } from "next/cache";
import * as book from "@/lib/dal/clinic/book";
import * as catalogue from "@/lib/dal/clinic/catalogue";
import * as checkout from "@/lib/dal/clinic/checkout";
import * as people from "@/lib/dal/clinic/clients";
import { attempt } from "./result";

/**
 * The clinic's server actions. Each only names a DAL function: the permission
 * check, the transaction and the audit entry are all in there.
 */

type Args<F extends (...args: never[]) => unknown> = Parameters<F>;

/** Runs a change and lets every clinic screen pick it up. */
async function change<T>(run: () => Promise<T>) {
  const result = await attempt(run);
  if (result.ok) revalidatePath("/clinic", "layout");
  return result;
}

/* ---- the book */
export async function loadTicket(id: string) {
  return attempt(() => book.readTicket(id));
}
export async function loadClient(id: string) {
  return attempt(() => book.readClientSummary(id));
}
export async function searchClientsAction(query: string) {
  return attempt(() => people.findClients(query));
}
export async function bookAction(...args: Args<typeof book.bookAppointment>) {
  return change(() => book.bookAppointment(...args));
}
export async function moveAction(...args: Args<typeof book.dragAppointment>) {
  return change(() => book.dragAppointment(...args));
}
export async function arrivedAction(...args: Args<typeof book.markArrived>) {
  return change(() => book.markArrived(...args));
}
export async function confirmAction(...args: Args<typeof book.confirmAppointment>) {
  return change(() => book.confirmAppointment(...args));
}
export async function cancelAction(...args: Args<typeof book.cancelAppointment>) {
  return change(async () => void (await book.cancelAppointment(...args)));
}
export async function decideAction(...args: Args<typeof book.decideOnlineRequest>) {
  return change(async () => void (await book.decideOnlineRequest(...args)));
}
export async function blockAction(...args: Args<typeof book.blockTime>) {
  return change(async () => void (await book.blockTime(...args)));
}
export async function unblockAction(...args: Args<typeof book.unblockTime>) {
  return change(() => book.unblockTime(...args));
}
export async function waitlistAddAction(...args: Args<typeof book.addToWaitlist>) {
  return change(() => book.addToWaitlist(...args));
}
export async function waitlistRemoveAction(id: string) {
  return change(async () => void (await book.removeFromWaitlist(id)));
}

/* ---- checkout */
export async function startTransactionAction(clientId: string | null) {
  return change(async () => (await checkout.startTransaction(clientId)).id);
}
export async function searchSellableAction(query: string) {
  return attempt(() => checkout.searchSellable(query));
}
export async function saveLinesAction(...args: Args<typeof checkout.saveLines>) {
  return change(() => checkout.saveLines(...args));
}
export async function depositAction(...args: Args<typeof checkout.takeDeposit>) {
  return change(() => checkout.takeDeposit(...args));
}
export async function closeAction(...args: Args<typeof checkout.closeAndPay>) {
  return change(() => checkout.closeAndPay(...args));
}
export async function voidAction(...args: Args<typeof checkout.voidClosedTicket>) {
  return change(() => checkout.voidClosedTicket(...args));
}
export async function balanceAction(...args: Args<typeof checkout.editBalance>) {
  return change(() => checkout.editBalance(...args));
}
export async function giftCardLookupAction(code: string) {
  return attempt(() => checkout.lookUpGiftCard(code));
}
export async function giftCardRegisterAction(...args: Args<typeof checkout.registerGiftCard>) {
  return change(async () => void (await checkout.registerGiftCard(...args)));
}
export async function giftCardDisableAction(...args: Args<typeof checkout.setGiftCardDisabled>) {
  return change(async () => void (await checkout.setGiftCardDisabled(...args)));
}

/* ---- clients */
export async function saveClientAction(...args: Args<typeof people.saveClient>) {
  return change(async () => {
    const client = await people.saveClient(...args);
    return { id: client.id, name: `${client.firstName} ${client.lastName}`.trim(), phone: client.phone };
  });
}
export async function archiveClientAction(...args: Args<typeof people.setClientArchived>) {
  return change(() => people.setClientArchived(...args));
}
export async function mergeClientsAction(...args: Args<typeof people.mergeTwoClients>) {
  return change(async () => void (await people.mergeTwoClients(...args)));
}
export async function addNoteAction(...args: Args<typeof people.addClientNote>) {
  return change(() => people.addClientNote(...args));
}
export async function removeNoteAction(id: string) {
  return change(async () => void (await people.removeClientNote(id)));
}
export async function addRecordAction(...args: Args<typeof people.addTreatmentRecord>) {
  return change(() => people.addTreatmentRecord(...args));
}
export async function addPhotoAction(formData: FormData) {
  return change(async () => {
    const file = formData.get("photo");
    const bytes = file instanceof File ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array();
    const kind = formData.get("kind");
    return people.addClientPhoto({
      clientId: String(formData.get("clientId") ?? ""),
      kind: kind === "before" || kind === "after" ? kind : "other",
      caption: String(formData.get("caption") ?? ""),
      bytes,
    });
  });
}
export async function removePhotoAction(id: string) {
  return change(async () => void (await people.removeClientPhoto(id)));
}
export async function submitFormAction(...args: Args<typeof people.submitForm>) {
  return change(() => people.submitForm(...args));
}

/* ---- what the clinic offers, and who works there */
export async function searchSuppliesAction(query: string) {
  return attempt(() => catalogue.searchSupplies(query));
}
export async function saveServiceAction(...args: Args<typeof catalogue.writeService>) {
  return change(async () => (await catalogue.writeService(...args)).id);
}
export async function saveCategoryAction(...args: Args<typeof catalogue.writeCategory>) {
  return change(async () => (await catalogue.writeCategory(...args)).id);
}
export async function savePackageAction(...args: Args<typeof catalogue.writePackage>) {
  return change(async () => (await catalogue.writePackage(...args)).id);
}
export async function saveResourceAction(...args: Args<typeof catalogue.writeResource>) {
  return change(async () => (await catalogue.writeResource(...args)).id);
}
export async function archiveAction(...args: Args<typeof catalogue.setArchived>) {
  return change(() => catalogue.setArchived(...args));
}
export async function saveEmployeeAction(...args: Args<typeof catalogue.writeEmployee>) {
  return change(async () => (await catalogue.writeEmployee(...args)).userId);
}
export async function shiftDayAction(...args: Args<typeof catalogue.writeShiftDay>) {
  return change(() => catalogue.writeShiftDay(...args));
}
export async function clearShiftDayAction(...args: Args<typeof catalogue.removeShiftDay>) {
  return change(() => catalogue.removeShiftDay(...args));
}
export async function saveSettingsAction(...args: Args<typeof catalogue.writeClinicSettings>) {
  return change(async () => void (await catalogue.writeClinicSettings(...args)));
}
export async function saveFormAction(...args: Args<typeof catalogue.writeForm>) {
  return change(async () => (await catalogue.writeForm(...args)).id);
}
