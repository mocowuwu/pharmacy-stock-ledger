"use server";

import { revalidatePath } from "next/cache";
import * as transfers from "@/lib/dal/transfers";
import { attempt } from "@/app/(clinic)/clinic/result";

/** The same transfers the clinic's Products section sends: one set of rules, in the DAL. */
async function change<T>(run: () => Promise<T>) {
  const result = await attempt(run);
  // Stock moved: the list, both shelves' items and their alerts are all out of date.
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function findToSendAction(text: string) {
  return attempt(() => transfers.findToSend(text));
}
export async function sendTransferAction(input: Parameters<typeof transfers.createTransfer>[0]) {
  return change(() => transfers.createTransfer(input));
}
export async function receiveTransferAction(id: string) {
  return change(async () => void (await transfers.acceptTransfer(id)));
}
export async function cancelTransferAction(id: string, reason: string) {
  return change(async () => void (await transfers.callBackTransfer(id, reason)));
}
