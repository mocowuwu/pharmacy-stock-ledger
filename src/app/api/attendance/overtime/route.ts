import { z } from "zod";
import { getDb } from "@/db";
import { caller, preflight, readBody, refuse, refusalResponse, reply } from "@/lib/attendance/http";
import { requestEarlyOvertime } from "@/lib/attendance/service";

const Body = z.object({ reason: z.string().min(1).max(500) });

/** Asking for an early start to count, after checking in without asking. */
export async function POST(request: Request) {
  const who = await caller(request);
  if (!who.ok) return who.response;
  const input = await readBody(request, Body);
  if (!input) return refuse(request, "bad_request");
  try {
    await requestEarlyOvertime(await getDb(), {
      userId: who.caller.user.id,
      placement: who.caller.placement,
      reason: input.reason,
    });
    return reply(request, { ok: true });
  } catch (error) {
    return refusalResponse(request, error);
  }
}

export const OPTIONS = preflight;
