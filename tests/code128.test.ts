import { describe, expect, it } from "vitest";
import { code128, CODE128_PATTERNS, code128Symbols } from "@/lib/format/code128";

describe("Code 128", () => {
  it("has a table with no slip in it", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
    CODE128_PATTERNS.forEach((p, i) => {
      const widths = [...p].map(Number);
      expect(widths.reduce((a, b) => a + b, 0), String(i)).toBe(i === 106 ? 13 : 11);
      // The bars of every symbol add up to an even number; that is how scanners catch a misread.
      if (i !== 106) expect((widths[0] + widths[2] + widths[4]) % 2, String(i)).toBe(0);
    });
  });
  it("encodes the known example, and digits two at a time", () => {
    // The textbook "PJJ123C" checks to 54 behind start A (103), so to 55 behind start B (104).
    expect(code128Symbols("PJJ123C")).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
    expect(code128Symbols("123456")!.slice(0, 4)).toEqual([105, 12, 34, 56]);
    expect(code128Symbols("8991234567890")!.slice(0, 4)).toEqual([104, 24, 99, 99]);
  });
  it("leaves quiet space on both sides and refuses what it cannot hold", () => {
    const bars = code128("PCT500")!;
    expect(bars.bars[0].x).toBe(10);
    expect(bars.width - Math.max(...bars.bars.map((b) => b.x + b.width))).toBe(10);
    expect(code128("Paracétamol")).toBeNull();
    expect(code128("")).toBeNull();
  });
});
