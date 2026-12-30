/**
 * Code 128, drawn as bars.
 *
 * Price labels carry the code the till already looks products up by, whatever
 * it is made of: thirteen digits off a box, or the pharmacy's own `PCT500`.
 * Code 128 holds both, and every handheld scanner reads it.
 */

/** Bar, space, bar, space, bar, space: the widths of each symbol, 0 to 105, then the stop. */
const PATTERNS =
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112".split(" ");
const [START_B, START_C, STOP] = [104, 105, 106];

/** The symbols for a text, or null when it holds something a barcode cannot. */
export function code128Symbols(text: string): number[] | null {
  if (!/^[\x20-\x7e]{1,48}$/u.test(text)) return null;
  // Digits go two to a symbol, which keeps a box's number narrow enough for a small label.
  const pairs = /^(?:\d\d)+$/u.test(text);
  const body = pairs ? text.match(/\d\d/gu)!.map(Number) : [...text].map((c) => c.charCodeAt(0) - 32);
  if (!pairs && /^\d{5,}$/u.test(text)) {
    // An odd run: its first digit alone, then the rest in pairs.
    const rest = text.slice(1).match(/\d\d/gu)!.map(Number);
    return finish([START_B, text.charCodeAt(0) - 32, 99, ...rest]);
  }
  return finish([pairs ? START_C : START_B, ...body]);
}

function finish(symbols: number[]): number[] {
  const check = symbols.reduce((sum, value, i) => sum + value * Math.max(1, i), 0) % 103;
  return [...symbols, check, STOP];
}

export type Bars = { width: number; bars: Array<{ x: number; width: number }> };

/** Where the black bars stand, in modules, with the quiet space a scanner needs on both sides. */
export function code128(text: string, quiet = 10): Bars | null {
  const symbols = code128Symbols(text);
  if (!symbols) return null;
  const bars: Bars["bars"] = [];
  let x = quiet;
  for (const symbol of symbols) {
    [...PATTERNS[symbol]].forEach((w, i) => {
      if (i % 2 === 0) bars.push({ x, width: Number(w) });
      x += Number(w);
    });
  }
  return { width: x + quiet, bars };
}

/** For the test that the table above was copied without a slip. */
export const CODE128_PATTERNS: readonly string[] = PATTERNS;
