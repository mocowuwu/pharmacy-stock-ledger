"use server";

import { attempt } from "@/app/(clinic)/clinic/result";
import { bookingSlots, sendBooking } from "@/lib/dal/clinic/online";

/** Called by people with no account: the shape of what they send is checked in the DAL. */
export async function slotsAction(input: { firstDay: string; choices: Array<{ serviceId: string; employeeId: string | null }> }) {
  return attempt(() => bookingSlots(input));
}
export async function sendBookingAction(input: {
  day: string; minute: number; choices: Array<{ serviceId: string; employeeId: string | null }>;
  client: { firstName: string; lastName?: string; phone: string; email?: string | null }; notes?: string | null; acceptPolicy: boolean;
}) {
  return attempt(() => sendBooking(input));
}
