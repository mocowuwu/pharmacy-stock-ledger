/** A day from the address bar, or the fallback: anything can be typed there. */
export function dayParam(value: unknown, fallback: string): string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value) && !Number.isNaN(Date.parse(value)) ? value : fallback;
}
