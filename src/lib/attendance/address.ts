/**
 * The address attendees' phones use: the pharmacy server's own name on the
 * port Tailscale Funnel publishes (8443), where only `/api/attendance` is
 * served. `ATTENDANCE_PUBLIC_URL` overrides it for an install set up some
 * other way.
 */
export const FUNNEL_PORT = 8443;

export function attendanceAddress(headers: Headers): string {
  const configured = process.env.ATTENDANCE_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/u, "");
  const host = (headers.get("x-forwarded-host") ?? headers.get("host") ?? "").trim();
  const name = host.replace(/:\d+$/u, "");
  if (name.endsWith(".ts.net")) return `https://${name}:${FUNNEL_PORT}`;
  const proto = headers.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}

/** Where the install page is, for the owner to send to staff. */
export function attendanceInstallLink(headers: Headers): string {
  return `${attendanceAddress(headers)}/api/attendance/install`;
}
