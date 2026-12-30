import { NextResponse } from "next/server";
import { keepKioskKey, kioskKeyWorks } from "@/lib/dal/clinic/desk";

/** The set-up link opened on the tablet itself: its browser keeps the key and the address bar loses it. */
export async function GET(_request: Request, { params }: RouteContext<"/book/kiosk/start/[token]">) {
  const { token } = await params;
  if (await kioskKeyWorks(token)) await keepKioskKey(token);
  return new NextResponse(null, { status: 303, headers: { location: "/book/kiosk", "referrer-policy": "no-referrer", "cache-control": "no-store" } });
}
