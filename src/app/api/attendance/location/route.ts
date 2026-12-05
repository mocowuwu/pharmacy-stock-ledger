import { getDb } from "@/db";
import { caller, FixSchema, MomentSchema, preflight, readBody, refuse, refusalResponse, reply } from "@/lib/attendance/http";
import { recordPing } from "@/lib/attendance/service";

const Body = MomentSchema.extend({ fix: FixSchema });

/**
 * Where the phone is, every few minutes while on shift. Sent by the app's
 * background service, which the attendee is told about and sees as a
 * notification the whole time it runs.
 */
export async function POST(request: Request) {
  const who = await caller(request);
  if (!who.ok) return who.response;
  const input = await readBody(request, Body);
  if (!input) return refuse(request, "bad_request");
  try {
    const result = await recordPing(await getDb(), {
      device: who.caller.device,
      userId: who.caller.user.id,
      placement: who.caller.placement,
      request: input,
      received: new Date(),
    });
    // `onShift: false` tells the phone to stop reporting.
    return reply(request, { onShift: result.recorded, inside: result.inside, pingMinutes: who.caller.placement.clinic.pingMinutes });
  } catch (error) {
    return refusalResponse(request, error);
  }
}

export const OPTIONS = preflight;
