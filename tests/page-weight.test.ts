import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));

/**
 * The translations are some 390 KB. Handed to the browser as a prop they were
 * written into every page and into the answer to every save; as a script they
 * are fetched once and kept.
 */
describe("what every page carries", () => {
  it("leaves the translations to the browser's own copy", () => {
    const sending = files("src").filter((f) => /\.tsx?$/u.test(f) && !f.startsWith(join("src", "i18n", "browser")) && /NextIntlClientProvider|\bgetMessages\b/u.test(readFileSync(f, "utf8")));
    expect(sending).toEqual([]);
  });
});
