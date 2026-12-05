import { z } from "zod";
import { getDb } from "@/db";
import type { CheckResponse } from "@/lib/attendance/contract";
import { caller, FixSchema, MomentSchema, preflight, readBody, refuse, refusalResponse, reply } from "@/lib/attendance/http";
import { checkOut, sessionInfos } from "@/lib/attendance/service";

const Body = MomentSchema.extend({
  clientId: z.uuid(),
  fix: FixSchema,
  confirmed: z.literal(true),
  overtimeReason: z.string().max(500).nullish(),
});

/**
 * Check-out from the app: a position *and* the attendee's own confirmation
 * on screen. The server judges the position again and dates it on its own
 * clock; see `checkOut` in `src/lib/attendance/service.ts` for the rules.
 */
export async function POST(request: Request) {
  const who = await caller(request);
  if (!who.ok) return who.response;
  const input = await readBody(request, Body);
  if (!input) return refuse(request, "bad_request");

  const db = await getDb();
  try {
    const outcome = await checkOut(db, {
      device: who.caller.device,
      userId: who.caller.user.id,
      placement: who.caller.placement,
      request: input,
      received: new Date(),
    });
    const [session] = await sessionInfos(db, [outcome.session]);
    const body: CheckResponse = { session, flagged: outcome.flagged };
    return reply(request, body);
  } catch (error) {
    return refusalResponse(request, error);
  }
}

export const OPTIONS = preflight;
