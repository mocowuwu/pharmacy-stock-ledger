import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import nextConfig from "../next.config";
import { proxy } from "@/proxy";
import { SESSION_COOKIE, STALE_SESSION_PARAM } from "@/lib/auth/session";

function request(path: string, cookie?: string) {
  return new NextRequest(new URL(path, "http://pharmacy.local"), {
    headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {},
  });
}

describe("proxy", () => {
  it("sends a signed-out visitor to sign in", () => {
    const res = proxy(request("/items"));
    expect(res.headers.get("location")).toBe("http://pharmacy.local/login?next=%2Fitems");
  });

  it("leaves the clinic's public pages open, and nothing that only starts like them", () => {
    for (const path of ["/book", "/book/visit/abc", "/book/kiosk"]) {
      expect(proxy(request(path)).headers.get("location")).toBeNull();
    }
    expect(proxy(request("/bookkeeping")).headers.get("location")).toContain("/login");
    expect(proxy(request("/clinic")).headers.get("location")).toContain("/login");
  });

  // Next's request.url is the listen address (localhost); sending the phone
  // there is "localhost refused to connect". The client's own Host wins.
  it("redirects to the host the client used, not the listen address", () => {
    const req = new NextRequest(new URL("/items", "http://localhost:3000"), {
      headers: { host: "pharmacy.tail1234.ts.net", "x-forwarded-proto": "https" },
    });
    expect(proxy(req).headers.get("location")).toBe(
      "https://pharmacy.tail1234.ts.net/login?next=%2Fitems",
    );
  });

  it("sends a browser holding a cookie away from the sign-in form", () => {
    const res = proxy(request("/login", "token"));
    expect(res.headers.get("location")).toBe("http://pharmacy.local/");
  });

  // The loop this guards against: a revoked session's cookie made every page
  // redirect to /login, and /login redirect back to /, until the browser gave
  // up. A page that finds the session dead marks the redirect; the proxy must
  // then show the form and drop the cookie, not bounce it again.
  it("drops a cookie a page has found dead, and shows the form", () => {
    const res = proxy(request(`/login?${STALE_SESSION_PARAM}=1`, "revoked"));
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toMatch(
      new RegExp(`^${SESSION_COOKIE}=;.*Expires=Thu, 01 Jan 1970`),
    );
  });
});

describe("uploads behind the proxy", () => {
  // Next cuts a request off at 10 MB for the proxy unless told otherwise, and
  // the action then reads half a file.
  it("are kept whole up to what a server action accepts", () => {
    const { experimental } = nextConfig;
    expect(experimental?.proxyClientMaxBodySize).toBe(experimental?.serverActions?.bodySizeLimit);
  });
});
