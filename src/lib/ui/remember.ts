/**
 * How somebody left a screen -- whose columns, which view, which filter -- so
 * that going back to it from a menu does not start again. The screens keep all
 * of that in their address, so remembering a screen is remembering its query.
 */

/** Asks for something once: opening a ticket, starting a booking. Never kept. */
const ONCE = ["ticket", "book", "new", "select", "closed", "change"];
/** Where somebody had got to, not how they like it: gone by the next day. */
const PASSING = ["day", "from", "to", "month", "page", "before", "q"];

export type Kept = Record<string, { usual: string; passing: string; on: string }>;

/**
 * What is remembered after arriving at `url`. An address with nothing in it
 * forgets only when it was reached from the same screen, which is somebody
 * clearing a filter; the sign-in or a link elsewhere landing there is not.
 */
export function remember(kept: Kept, url: string, from: string | null, today: string): Kept {
  const [path, query = ""] = url.split("?");
  const usual = new URLSearchParams(query);
  const passing = new URLSearchParams();
  for (const key of [...usual.keys()]) {
    if (PASSING.includes(key)) passing.set(key, usual.get(key)!);
    if (PASSING.includes(key) || ONCE.includes(key)) usual.delete(key);
  }
  if (!query && from?.split("?")[0] !== path) return kept;
  // Only a one-off in the address: that says nothing about how it was left.
  if (query && !`${usual}` && !`${passing}`) return kept;
  return { ...kept, [path!]: { usual: `${usual}`, passing: `${passing}`, on: today } };
}

/** Where a menu's link should lead. One that already asks for something is left alone. */
export function recall(kept: Kept, href: string, today: string): string {
  const was = href.includes("?") ? undefined : kept[href];
  if (!was) return href;
  const query = [was.usual, was.on === today ? was.passing : ""].filter(Boolean).join("&");
  return query ? `${href}?${query}` : href;
}
