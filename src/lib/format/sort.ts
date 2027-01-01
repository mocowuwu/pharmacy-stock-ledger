/**
 * Putting a column in order from what it shows on screen: money, counts and
 * dates by size, everything else by name. Pure, so it can be tested.
 */

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12,
};

export type SortValue = number | string | null;

export function sortValue(shown: string): SortValue {
  const text = shown.replace(/\s+/gu, " ").trim();
  if (!text || text === "–" || text === "-") return null;
  // "31 Dec 2026", with a time after it or not; a weekday before it is skipped.
  const date = /^(?:\p{L}{3,6},? )?(\d{1,2}) (\p{L}{3,4})\p{L}* (\d{4})(?:\D+(\d{1,2})[.:](\d{2}))?/u.exec(text);
  const month = date && MONTHS[date[2]!.slice(0, 3).toLowerCase()];
  if (date && month) return Date.UTC(Number(date[3]), month - 1, Number(date[1]), Number(date[4] ?? 0), Number(date[5] ?? 0));
  const time = /^(\d{1,2})[.:](\d{2})(?!\d)/u.exec(text);
  if (time) return Number(time[1]) * 60 + Number(time[2]);
  const number = /^([-−+]?) ?(?:Rp ?)?(\d[\d.,]*)/u.exec(text);
  if (number) {
    const digits = number[2]!.replace(/[.,]+$/u, "");
    // Three digits after every mark is thousands; anything else is a decimal.
    const plain = /^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/u.test(digits) ? digits.replace(/[.,]/gu, "") : digits.replace(",", ".");
    const value = Number(plain);
    if (Number.isFinite(value)) return number[1] === "-" || number[1] === "−" ? -value : value;
  }
  return text;
}

/** Empty cells stay at the bottom whichever way the column is turned. */
export function compareShown(a: string, b: string, direction: 1 | -1): number {
  const [x, y] = [sortValue(a), sortValue(b)];
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  if (typeof x === "number" && typeof y === "number" && x !== y) return (x - y) * direction;
  if (typeof x !== typeof y) return (typeof x === "number" ? -1 : 1) * direction;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }) * direction;
}
