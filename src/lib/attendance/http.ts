import "server-only";

import { z } from "zod";
import { getDb } from "@/db";
import { APP_ORIGINS } from "@/lib/offline/contract";
import { bearer } from "@/lib/offline/http";
import type { AttendanceError, AttendanceErrorCode, Moment } from "./contract";
import { AttendanceRefusal, deviceForToken, placementOf, type DeviceContext, type Placement } from "./service";

/**
 * Plumbing for `/api/attendance/*`.
 *
 * These are the only routes Tailscale Funnel publishes to the internet. So
 * every one of them is written for a stranger: a token or the sign-in rate
 * limits stand in front of everything, nothing answers with more than the
 * caller already knows, and the rest of the pharmacy is simply not on that
 * address.
 */

/**
 * In development only, the app's screens served by `npm run dev` in mobile/
 * (http://localhost:5173) may call in too, so attendance can be tried in a
 * desktop browser. A production build never answers that origin.
 */
const DEV_APP_ORIGIN = /^http:\/\/localhost:\d+$/u;

function allowedOrigin(origin: string): boolean {
  if ((APP_ORIGINS as readonly string[]).includes(origin)) return true;
  return process.env.NODE_ENV === "development" && DEV_APP_ORIGIN.test(origin);
}

function cors(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  if (!origin || !allowedOrigin(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export function preflight(request: Request): Response {
  return new Response(null, { status: 204, headers: cors(request) });
}

export function reply(request: Request, body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { ...cors(request), "Cache-Control": "no-store" } });
}

const STATUS: Partial<Record<AttendanceErrorCode, number>> = {
  bad_request: 400,
  invalid_credentials: 401,
  unauthorized: 401,
  locked: 423,
  rate_limited: 429,
  suspended: 403,
  not_attendee: 403,
  no_clinic: 403,
  device_pending: 403,
  device_refused: 403,
  password_change_required: 403,
  already_checked_in: 409,
  not_checked_in: 409,
  already_requested: 409,
};

export function refuse(
  request: Request,
  code: AttendanceErrorCode,
  extra: Omit<AttendanceError, "error"> = {},
): Response {
  return reply(request, { error: code, ...extra } satisfies AttendanceError, STATUS[code] ?? 422);
}

/** Turns a rule's refusal into its answer; anything else is a real error. */
export function refusalResponse(request: Request, error: unknown): Response {
  if (error instanceof AttendanceRefusal) {
    return refuse(request, error.code as AttendanceErrorCode, error.detail);
  }
  throw error;
}

export const FixSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000),
  mock: z.boolean(),
});

export const MomentSchema = z.object({
  capturedElapsed: z.number().finite(),
  capturedBoot: z.number().int(),
  capturedWall: z.number().finite(),
  sentElapsed: z.number().finite(),
  sentBoot: z.number().int(),
}) satisfies z.ZodType<Moment>;

export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T | null> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

export type Caller = DeviceContext & { placement: Placement };

/**
 * The approved phone and its attendee, or the answer that turns them away.
 * `allowPasswordChange` lets the one route that changes the password through
 * while a temporary one is still in force.
 */
export async function caller(
  request: Request,
  options: { allowPasswordChange?: boolean } = {},
): Promise<{ ok: true; caller: Caller } | { ok: false; response: Response }> {
  const db = await getDb();
  const context = await deviceForToken(db, bearer(request));
  if (!context) return { ok: false, response: refuse(request, "unauthorized") };
  if (context.device.status === "pending") return { ok: false, response: refuse(request, "device_pending") };
  if (context.device.status !== "approved") return { ok: false, response: refuse(request, "device_refused") };
  if (context.user.mustChangePassword && !options.allowPasswordChange) {
    return { ok: false, response: refuse(request, "password_change_required") };
  }
  const placement = await placementOf(db, context.user.id);
  if (!placement) return { ok: false, response: refuse(request, "no_clinic") };
  return { ok: true, caller: { ...context, placement } };
}
