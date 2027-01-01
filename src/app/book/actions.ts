"use server";

import { attempt } from "@/app/(clinic)/clinic/result";
import { readFormBody } from "@/app/(clinic)/clinic/form-body";
import * as booking from "@/lib/dal/clinic/online";
import * as portal from "@/lib/dal/clinic/portal";
import * as shop from "@/lib/dal/clinic/shop";
import * as desk from "@/lib/dal/clinic/desk";
import type { VisitAccess } from "@/lib/dal/clinic/portal";

/**
 * Called by people with no staff account. Nothing here trusts what it is
 * handed: the shape is checked in the DAL, and so is whose link or sign-in it
 * comes with.
 */
type Choice = { serviceId: string; employeeId: string | null };

export async function slotsAction(input: { clinic?: string | null; firstDay: string; choices: Choice[] }) {
  return attempt(() => booking.bookingSlots(input));
}
export async function nextDayAction(input: { clinic?: string | null; firstDay: string; choices: Choice[] }) {
  return attempt(() => booking.nextDay(input));
}
export async function sendBookingAction(input: {
  clinic?: string | null;
  day: string; minute: number; choices: Choice[];
  client: { firstName: string; lastName?: string; phone: string; email?: string | null }; notes?: string | null; address?: string | null; acceptPolicy: boolean;
}) {
  return attempt(() => booking.sendBooking(input));
}
export async function openDoorAction(password: string, clinic: string | null) {
  return attempt(() => booking.openDoor(password, clinic));
}

/* ---- one visit */
export async function comingAction(by: VisitAccess) {
  return attempt(() => portal.sayComing(by));
}
export async function callOffAction(by: VisitAccess, reason: string | null) {
  return attempt(() => portal.callOff(by, reason));
}
export async function moveWeekAction(by: VisitAccess, firstDay: string) {
  return attempt(() => portal.moveWeek(by, firstDay));
}
export async function moveToAction(by: VisitAccess, to: { day: string; minute: number }) {
  return attempt(() => portal.moveTo(by, to));
}
export async function openFormAction(by: VisitAccess, formId: string) {
  return attempt(() => portal.openForm(by, formId));
}

/* ---- what a link in a message opens */
export async function answerFormAction(token: string, body: FormData) {
  return attempt(async () => portal.answerForm(token, await readFormBody(body)));
}
export async function reviewAction(token: string, input: { stars: number; comment: string | null; mayShow: boolean }) {
  return attempt(() => portal.leaveReview(token, input));
}
export async function wentToGoogleAction(token: string) {
  return attempt(() => portal.wentToGoogle(token));
}
export async function stopAction(token: string, stop: boolean) {
  return attempt(() => portal.stopMessages(token, stop));
}

/* ---- accounts */
export async function clientSignInAction(input: { clinic: string | null; who: string; password: string }) {
  return attempt(() => portal.clientSignIn(input));
}
export async function clientSignOutAction() {
  return attempt(() => portal.clientSignOut());
}
export async function accountLinkAction(email: string, clinic: string | null) {
  return attempt(() => portal.askAccountLink(email, clinic));
}
export async function joinAction(token: string, password: string) {
  return attempt(() => portal.joinWithPassword(token, password));
}
export async function saveMyDetailsAction(input: Parameters<typeof portal.saveMyDetails>[0]) {
  return attempt(() => portal.saveMyDetails(input));
}

/* ---- gift cards */
export async function orderGiftAction(input: Parameters<typeof shop.orderGift>[0]) {
  return attempt(() => shop.orderGift(input));
}
export async function giftBalanceAction(code: string, clinic: string | null) {
  return attempt(() => shop.giftBalance(code, clinic));
}

/* ---- the tablet at the front desk */
export async function kioskVisitsAction(phone: string) {
  return attempt(() => desk.deskVisits(phone));
}
export async function kioskArriveAction(ticketId: string, phone: string) {
  return attempt(() => desk.deskArrive(ticketId, phone));
}
export async function kioskTimeAction(input: { serviceId: string; employeeId: string | null }) {
  return attempt(() => desk.deskTime(input));
}
export async function kioskWalkInAction(input: Parameters<typeof desk.deskWalkIn>[0]) {
  return attempt(() => desk.deskWalkIn(input));
}
