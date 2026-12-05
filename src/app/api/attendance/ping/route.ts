import { publicBranding } from "@/lib/dal/settings";
import type { AttendancePing } from "@/lib/attendance/contract";
import { preflight, reply } from "@/lib/attendance/http";

/** "Is this the attendance server?" -- asked by the app's setup screen. Says no more than the sign-in screen. */
export async function GET(request: Request) {
  const branding = await publicBranding();
  const body: AttendancePing = {
    ok: true,
    app: "confi-d-attendance",
    businessName: branding.businessName ?? "",
  };
  return reply(request, body);
}

export const OPTIONS = preflight;
