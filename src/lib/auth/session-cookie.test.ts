import { afterEach, describe, expect, it, vi } from "vitest";
import { cookieSecureFor } from "./session";

describe("the session cookie's secure flag", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is set over HTTPS, as Tailscale Serve reports it", () => {
    expect(cookieSecureFor("https")).toBe(true);
    expect(cookieSecureFor("HTTPS")).toBe(true);
    expect(cookieSecureFor("https, http")).toBe(true);
  });

  it("is not set over plain HTTP, where the browser would throw the cookie away", () => {
    expect(cookieSecureFor("http")).toBe(false);
    expect(cookieSecureFor(null)).toBe(false);
    expect(cookieSecureFor("http, https")).toBe(false);
  });

  // The installer wrote COOKIE_SECURE=true when remote access went on; a PC
  // still on http://<ip>:3000 then lost its session on the next click.
  it("ignores COOKIE_SECURE either way", () => {
    vi.stubEnv("COOKIE_SECURE", "true");
    expect(cookieSecureFor("http")).toBe(false);
    vi.stubEnv("COOKIE_SECURE", "false");
    expect(cookieSecureFor("https")).toBe(true);
  });
});
