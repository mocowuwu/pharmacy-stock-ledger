import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { movedTo, STILL_HERE } from "@/lib/ui/moved";

const APP = join(__dirname, "../src/app");
const ID = "00000000-0000-4000-8000-000000000001";

/** Every address a folder of routes answers, with its groups left out and its parameters filled in. */
function addresses(folder: string, file: string, at = ""): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      if (entry.name.startsWith("_")) return [];
      const name = entry.name.startsWith("(") ? "" : `/${entry.name.startsWith("[") ? ID : entry.name}`;
      return addresses(join(folder, entry.name), file, at + name);
    }
    return entry.name === file ? [at || "/"] : [];
  });
}

/** Whether some page answers an address, taking a folder's own name before a parameter. */
const pages = new Set(addresses(join(APP, "(clinic)"), "page.tsx"));

describe("the old interface's addresses", () => {
  const old = addresses(join(APP, "(app)"), "page.tsx");

  it("every old screen leads to a clinic screen that exists", () => {
    expect(old.length).toBeGreaterThan(30);
    for (const address of old) {
      const to = movedTo(address);
      expect(to, address).toMatch(/^\/clinic/u);
      // A report is one page with its name in the address, so any part may be the parameter.
      const parts = to!.split("/");
      const candidates = [to!, ...parts.map((_, i) => [...parts.slice(0, i), ID, ...parts.slice(i + 1)].join("/"))];
      expect(candidates.some((c) => pages.has(c)), `${address} -> ${to}`).toBe(true);
    }
  });

  it("a record keeps its id on the way", () => {
    expect(movedTo(`/sales/${ID}`)).toBe(`/clinic/products/sales/${ID}`);
    expect(movedTo(`/attendance/people/${ID}/settings`)).toBe(`/clinic/attendance/people/${ID}/settings`);
    expect(movedTo("/reports/margin")).toBe("/clinic/products/reports/margin");
  });

  it("files are still served where they were", () => {
    for (const address of STILL_HERE) expect(movedTo(address), address).toBeNull();
    for (const address of addresses(join(APP, "(app)"), "route.ts")) expect(movedTo(address), address).toBeNull();
  });

  it("nothing else moves: the clinic, the public pages, signing in", () => {
    for (const address of ["/", "/login", "/change-password", "/book", "/book/home", "/clinic", "/clinic/clients", "/salesman"]) expect(movedTo(address), address).toBeNull();
  });

  it("the old interface has no landing page of its own any more", () => {
    expect(existsSync(join(APP, "(app)/page.tsx"))).toBe(false);
    expect(existsSync(join(APP, "page.tsx"))).toBe(true);
  });
});
