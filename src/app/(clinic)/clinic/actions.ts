"use server";

import { redirect } from "next/navigation";
import { IMAGE_KINDS } from "@/lib/clinic/enums";
import { ClinicError } from "@/lib/clinic/errors";
import * as book from "@/lib/dal/clinic/book";
import * as catalogue from "@/lib/dal/clinic/catalogue";
import * as checkout from "@/lib/dal/clinic/checkout";
import * as imports from "@/lib/dal/clinic/import";
import * as mail from "@/lib/dal/clinic/messages";
import * as orders from "@/lib/dal/clinic/orders";
import * as people from "@/lib/dal/clinic/clients";
import * as money from "@/lib/dal/clinic/money";
import * as offers from "@/lib/dal/clinic/offers";
import * as reports from "@/lib/dal/clinic/reports";
import * as site from "@/lib/dal/clinic/site";
import * as staff from "@/lib/dal/clinic/staff";
import { readFormBody } from "./form-body";
import { attempt, change } from "./result";

/**
 * The clinic's server actions. Each only names a DAL function: the permission
 * check, the transaction and the audit entry are all in there.
 */

type Args<F extends (...args: never[]) => unknown> = Parameters<F>;

/* ---- the book */
export async function loadTicket(id: string) {
  return attempt(async () => ({ ...(await book.readTicket(id)), sending: await mail.sendingState() }));
}
export async function loadClient(id: string) {
  return attempt(() => book.readClientSummary(id));
}
export async function searchClientsAction(query: string) {
  return attempt(() => people.findClients(query));
}
/** What can be booked at another clinic, for a visit that is being moved there. */
export async function choicesAtAction(clinicId: string) {
  return attempt(() => book.bookingChoices(clinicId));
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
export async function waitlistRequestAction(ticketId: string) {
  return change(async () => void (await book.waitlistOnlineRequest(ticketId)));
}
export async function newestRequestAction() {
  return attempt(() => book.newestRequest());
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
export async function unblockManyAction(ids: string[]) {
  return change(() => book.unblockMany(ids));
}
export async function lastPricesAction(clientId: string, serviceIds: string[]) {
  return attempt(() => book.lastPrices(clientId, serviceIds));
}
export async function saveWaitlistAction(...args: Args<typeof book.writeWaitlist>) {
  return change(async () => void (await book.writeWaitlist(...args)));
}
export async function waitlistRemoveAction(id: string) {
  return change(async () => void (await book.removeFromWaitlist(id)));
}

/* ---- messages, campaigns, reviews */
export async function openMessageAction(id: string) {
  return change(() => mail.sendByHand(id));
}
export async function skipMessageAction(id: string) {
  return change(async () => void (await mail.dropMessage(id)));
}
export async function retryMessageAction(id: string) {
  return change(() => mail.tryAgain(id));
}
export async function sendFormAction(...args: Args<typeof mail.sendFormLink>) {
  return change(() => mail.sendFormLink(...args));
}
export async function sendReceiptAction(...args: Args<typeof mail.sendReceipt>) {
  return change(() => mail.sendReceipt(...args));
}
export async function askReviewAction(...args: Args<typeof mail.askForReview>) {
  return change(() => mail.askForReview(...args));
}
export async function inviteClientAction(...args: Args<typeof mail.inviteClient>) {
  return change(() => mail.inviteClient(...args));
}
export async function saveCampaignAction(...args: Args<typeof mail.writeCampaign>) {
  return change(async () => (await mail.writeCampaign(...args)).id);
}
export async function startCampaignAction(...args: Args<typeof mail.startCampaign>) {
  return change(async () => void (await mail.startCampaign(...args)));
}
export async function stopCampaignAction(id: string) {
  return change(async () => void (await mail.stopCampaign(id)));
}
export async function testCampaignAction(...args: Args<typeof mail.testCampaign>) {
  return attempt(() => mail.testCampaign(...args));
}
export async function previewAudienceAction(...args: Args<typeof mail.previewAudience>) {
  return attempt(() => mail.previewAudience(...args));
}
export async function writeReviewAction(...args: Args<typeof mail.writeReview>) {
  return change(async () => void (await mail.writeReview(...args)));
}
export async function showReviewAction(...args: Args<typeof mail.showReview>) {
  return change(() => mail.showReview(...args));
}
export async function replyReviewAction(...args: Args<typeof mail.replyToReview>) {
  return change(() => mail.replyToReview(...args));
}

/* ---- checkout */
export async function startTransactionAction(clientId: string | null) {
  return change(async () => (await checkout.startTransaction(clientId)).id);
}
export async function searchSellableAction(query: string, clinicId?: string) {
  return attempt(() => checkout.searchSellable(query, clinicId));
}
export async function batchesToSellAction(itemId: string, clinicId?: string) {
  return attempt(() => checkout.batchesToSell(itemId, clinicId));
}
export async function saveLinesAction(...args: Args<typeof checkout.saveLines>) {
  return change(() => checkout.saveLines(...args));
}
export async function promoteGroupAction(...args: Args<typeof checkout.promoteGroup>) {
  return change(() => checkout.promoteGroup(...args));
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
export async function refundAction(...args: Args<typeof checkout.giveRefund>) {
  return change(async () => (await checkout.giveRefund(...args)).refundNumber);
}
export async function correctClosedAction(...args: Args<typeof checkout.correctClosedTicket>) {
  return change(() => checkout.correctClosedTicket(...args));
}
export async function saveTaxAction(...args: Args<typeof checkout.writeTax>) {
  return change(async () => (await checkout.writeTax(...args)).id);
}
export async function switchTaxAction(...args: Args<typeof checkout.switchTax>) {
  return change(async () => void (await checkout.switchTax(...args)));
}
export async function saveDiscountLevelAction(...args: Args<typeof checkout.writeDiscountLevel>) {
  return change(async () => (await checkout.writeDiscountLevel(...args)).id);
}
export async function switchDiscountLevelAction(...args: Args<typeof checkout.switchDiscount>) {
  return change(async () => void (await checkout.switchDiscount(...args)));
}
export async function balanceAction(...args: Args<typeof checkout.editBalance>) {
  return change(() => checkout.editBalance(...args));
}
export async function giftCardLookupAction(...args: Args<typeof checkout.lookUpGiftCard>) {
  return attempt(() => checkout.lookUpGiftCard(...args));
}
export async function giftCardRegisterAction(...args: Args<typeof checkout.registerGiftCard>) {
  return change(async () => void (await checkout.registerGiftCard(...args)));
}
export async function giftCardDisableAction(...args: Args<typeof checkout.setGiftCardDisabled>) {
  return change(async () => void (await checkout.setGiftCardDisabled(...args)));
}

/* ---- promotions, points, memberships, gift card details */
export async function searchProductsAction(query: string) {
  return attempt(() => offers.searchProducts(query));
}
export async function savePromotionAction(...args: Args<typeof offers.writePromotion>) {
  return change(async () => (await offers.writePromotion(...args)).id);
}
export async function switchPromotionAction(...args: Args<typeof offers.switchPromotion>) {
  return change(async () => void (await offers.switchPromotion(...args)));
}
export async function starReportAction(...args: Args<typeof reports.starReport>) {
  return change(() => reports.starReport(...args));
}
export async function saveOptionAction(...args: Args<typeof offers.writeClinicOption>) {
  return change(async () => void (await offers.writeClinicOption(...args)));
}
export async function saveRewardAction(...args: Args<typeof offers.writeReward>) {
  return change(async () => (await offers.writeReward(...args)).id);
}
export async function archiveRewardAction(id: string) {
  return change(async () => void (await offers.archiveReward(id)));
}
export async function editPointsAction(...args: Args<typeof offers.editPoints>) {
  return change(() => offers.editPoints(...args));
}
export async function thankReferralAction(clientId: string) {
  return change(async () => void (await offers.thankReferral(clientId)));
}
export async function savePlanAction(...args: Args<typeof offers.writePlan>) {
  return change(async () => (await offers.writePlan(...args)).id);
}
export async function archivePlanAction(...args: Args<typeof offers.archivePlan>) {
  return change(async () => void (await offers.archivePlan(...args)));
}
export async function pauseMembershipAction(...args: Args<typeof offers.holdMembership>) {
  return change(async () => void (await offers.holdMembership(...args)));
}
export async function resumeMembershipAction(id: string) {
  return change(async () => void (await offers.restartMembership(id)));
}
export async function endMembershipAction(...args: Args<typeof offers.finishMembership>) {
  return change(async () => void (await offers.finishMembership(...args)));
}
export async function commentMembershipAction(...args: Args<typeof offers.commentMembership>) {
  return change(async () => void (await offers.commentMembership(...args)));
}
export async function fixSessionsAction(...args: Args<typeof offers.fixSessions>) {
  return change(async () => void (await offers.fixSessions(...args)));
}
export async function sessionHistoryAction(itemId: string) {
  return attempt(() => offers.readSessionHistory(itemId));
}
export async function readGiftCardAction(id: string) {
  return attempt(() => offers.readGiftCard(id));
}
export async function editGiftCardAction(...args: Args<typeof offers.editGiftCard>) {
  return change(async () => void (await offers.editGiftCard(...args)));
}

/* ---- clients */
export async function saveClientAction(...args: Args<typeof people.saveClient>) {
  return change(async () => {
    const client = await people.saveClient(...args);
    return { id: client.id, name: `${client.firstName} ${client.lastName}`.trim(), phone: client.phone };
  });
}
export async function saveContactAction(...args: Args<typeof people.setClientContact>) {
  return change(async () => void (await people.setClientContact(...args)));
}
export async function clientPhotosAction(clientId: string) {
  return attempt(() => people.recentPhotos(clientId));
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
export async function editNoteAction(...args: Args<typeof people.editClientNote>) {
  return change(() => people.editClientNote(...args));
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
      ticketId: String(formData.get("ticketId") ?? "") || null,
      bytes,
    });
  });
}
export async function removePhotoAction(id: string) {
  return change(async () => void (await people.removeClientPhoto(id)));
}
export async function submitFormAction(body: FormData) {
  return change(async () => {
    const { answers, files } = await readFormBody(body);
    return people.submitForm({ formId: String(body.get("formId") ?? ""), clientId: String(body.get("clientId") ?? ""), ticketId: String(body.get("ticketId") ?? "") || null, answers, files });
  });
}

/* ---- ordering products */
export async function toOrderCountAction() {
  return attempt(() => orders.countToOrder());
}
export async function searchOrderItemsAction(query: string) {
  return attempt(() => orders.searchOrderItems(query));
}
export async function saveOrderAction(...args: Args<typeof orders.writeOrder>) {
  return change(async () => (await orders.writeOrder(...args)).id);
}
export async function receiveOrderAction(...args: Args<typeof orders.bookInOrder>) {
  return change(() => orders.bookInOrder(...args));
}
export async function cancelOrderAction(...args: Args<typeof orders.dropOrder>) {
  return change(async () => void (await orders.dropOrder(...args)));
}
export async function orderPaidAction(...args: Args<typeof orders.setOrderPaid>) {
  return change(async () => void (await orders.setOrderPaid(...args)));
}
export async function itemOrderingAction(...args: Args<typeof orders.setItemOrdering>) {
  return change(() => orders.setItemOrdering(...args));
}
export async function emailOrderAction(orderId: string) {
  return change(() => orders.emailOrder(orderId));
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
/* ---- bringing lists over */
const uploaded = async (body: FormData) => {
  const file = body.get("file");
  return file instanceof File ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array();
};
export async function readImportAction(body: FormData) {
  return attempt(async () => imports.readImport(body.get("kind"), await uploaded(body)));
}
export async function checkImportAction(body: FormData) {
  return attempt(async () => imports.checkImport(JSON.parse(String(body.get("options"))), await uploaded(body)));
}
export async function runImportAction(body: FormData) {
  return change(async () => imports.writeImport(JSON.parse(String(body.get("options"))), await uploaded(body)));
}

export async function readOrchidAction(body: FormData) {
  return attempt(async () => imports.readOrchidBackup(await uploaded(body)));
}
export async function checkOrchidAction(body: FormData) {
  return attempt(async () => imports.checkOrchidBackup(JSON.parse(String(body.get("parts"))), await uploaded(body)));
}
export async function runOrchidAction(body: FormData) {
  return change(async () => imports.writeOrchidBackup(JSON.parse(String(body.get("parts"))), await uploaded(body)));
}

export async function saveBranchAction(...args: Args<typeof catalogue.writeBranch>) {
  return change(async () => (await catalogue.writeBranch(...args)).id);
}
export async function separateClinicsAction(...args: Args<typeof catalogue.writeSeparation>) {
  return change(() => catalogue.writeSeparation(...args));
}
export async function saveUserClinicsAction(...args: Args<typeof catalogue.writeUserBranches>) {
  return change(() => catalogue.writeUserBranches(...args));
}
export async function saveReportListAction(...args: Args<typeof staff.writeReportList>) {
  return change(() => staff.writeReportList(...args));
}
export async function archiveAction(...args: Args<typeof catalogue.setArchived>) {
  return change(() => catalogue.setArchived(...args));
}
export async function saveEmployeeAction(...args: Args<typeof staff.writeEmployeeRecord>) {
  return change(() => staff.writeEmployeeRecord(...args));
}
export async function employeeFutureAction(userId: string) {
  return attempt(() => staff.employeeFuture(userId));
}
export async function saveWeekAction(...args: Args<typeof staff.writeWeek>) {
  return change(() => staff.writeWeek(...args));
}
export async function closedDayAction(...args: Args<typeof staff.writeClosedDay>) {
  return change(() => staff.writeClosedDay(...args));
}
export async function saveLevelAction(...args: Args<typeof staff.writeAccessLevel>) {
  return change(async () => (await staff.writeAccessLevel(...args)).id);
}
export async function removeLevelAction(id: string) {
  return change(async () => void (await staff.removeAccessLevel(id)));
}
export async function assignLevelAction(...args: Args<typeof staff.setAccessLevel>) {
  return change(() => staff.setAccessLevel(...args));
}
export async function addLoginAction(...args: Args<typeof staff.addLogin>) {
  return change(() => staff.addLogin(...args));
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

/* ---- the drawer, tips and expenses */
export async function drawerForAction(...args: Args<typeof money.drawerFor>) {
  return attempt(() => money.drawerFor(...args));
}
export async function countDrawerAction(...args: Args<typeof money.countDrawer>) {
  return change(async () => void (await money.countDrawer(...args)));
}
export async function undoDrawerCountAction(id: string) {
  return change(async () => void (await money.undoDrawerCount(id)));
}
export async function cashMoveAction(...args: Args<typeof money.moveCash>) {
  return change(async () => void (await money.moveCash(...args)));
}
export async function undoCashMoveAction(id: string) {
  return change(async () => void (await money.undoCashMove(id)));
}
export async function payTipsAction(...args: Args<typeof money.payTips>) {
  return change(() => money.payTips(...args));
}
export async function addExpenseAction(...args: Args<typeof money.writeExpense>) {
  return change(async () => void (await money.writeExpense(...args)));
}
export async function voidExpenseAction(...args: Args<typeof money.undoExpense>) {
  return change(async () => void (await money.undoExpense(...args)));
}

/* ---- the time clock and pay */
export async function punchAction(...args: Args<typeof staff.punchClock>) {
  return change(async () => void (await staff.punchClock(...args)));
}
export async function saveTimeAction(...args: Args<typeof staff.writeTimeEntry>) {
  return change(async () => void (await staff.writeTimeEntry(...args)));
}
export async function voidTimeAction(id: string) {
  return change(async () => void (await staff.removeTimeEntry(id)));
}
export async function runPayrollAction(...args: Args<typeof staff.createPayroll>) {
  return change(() => staff.createPayroll(...args));
}
export async function payrollWarningsAction(from: string, to: string) {
  return change(() => staff.readPayrollWarnings(from, to));
}
export async function redoPayrollAction(id: string) {
  return change(() => staff.redoPayroll(id));
}
export async function dropPayrollAction(id: string) {
  return change(() => staff.dropPayroll(id));
}
export async function savePayAction(...args: Args<typeof staff.writeEmployeePay>) {
  return change(() => staff.writeEmployeePay(...args));
}
export async function saveProfileAction(...args: Args<typeof staff.writePayProfile>) {
  return change(() => staff.writePayProfile(...args));
}
export async function removeProfileAction(id: string) {
  return change(() => staff.removePayProfile(id));
}
export async function savePayExceptionsAction(...args: Args<typeof staff.writeGeneralExceptions>) {
  return change(() => staff.writeGeneralExceptions(...args));
}

/* ---- the public pages, the tablet and the gift cards ordered online */
export async function addImageAction(body: FormData) {
  return change(async () => {
    const file = body.get("picture");
    const kind = IMAGE_KINDS.find((k) => k === body.get("kind"));
    if (!kind || !(file instanceof File)) throw new ClinicError("photo_type");
    return site.addImage({ kind, ownerId: String(body.get("ownerId") ?? "") || null, caption: String(body.get("caption") ?? ""), bytes: new Uint8Array(await file.arrayBuffer()) });
  });
}
export async function removeImageAction(id: string) {
  return change(async () => void (await site.removeImage(id)));
}
export async function saveOnlineOfferAction(...args: Args<typeof site.saveOnlineOffer>) {
  return change(() => site.saveOnlineOffer(...args));
}
export async function addKioskAction(name: string) {
  return change(() => site.addKiosk(name));
}
export async function endKioskAction(id: string) {
  return change(() => site.endKiosk(id));
}
export async function becomeKioskAction(name: string) {
  const result = await attempt(() => site.becomeKiosk(name));
  if (!result.ok) return result;
  redirect("/book/kiosk");
}
export async function payGiftOrderAction(...args: Args<typeof site.takeGiftPayment>) {
  return change(() => site.takeGiftPayment(...args));
}
export async function cancelGiftOrderAction(id: string) {
  return change(async () => void (await site.dropGiftOrder(id)));
}
