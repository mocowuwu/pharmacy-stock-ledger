/**
 * The address this server was just reached on, from the request itself: what a
 * phone's setup screen has to be given.
 */
export function serverAddress(headers: Pick<Headers, "get">): string {
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "";
  const proto = headers.get("x-forwarded-proto") ?? (/^(localhost|127\.|\[::1\])/u.test(host) ? "http" : host.endsWith(".ts.net") ? "https" : "http");
  return `${proto}://${host}`;
}
