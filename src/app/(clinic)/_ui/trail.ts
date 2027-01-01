/**
 * Where this person has been in the clinic, so that the X on a record goes
 * back to the list, the ticket or the day it was opened from -- with its search
 * and filters -- and not always to the same place. Kept in memory: after a
 * reload the X goes to the record's own list.
 */
const trail: string[] = [];

export function visited(url: string) {
  if (trail.at(-1) === url) return;
  trail.push(url);
  if (trail.length > 40) trail.shift();
}

const path = (url: string) => url.split("?")[0];
/** A form that has been left is not somewhere to go back to. */
const passing = (url: string) => /\/(new|edit|merge|fill|count)$/.test(path(url)) || /[?&](new|book)=/.test(url);

/** The last place before this record, which also becomes the end of the trail. */
export function leave(record: string, fallback: string): string {
  for (let i = trail.length - 1; i >= 0; i--) {
    const at = path(trail[i]);
    if (at === record || at.startsWith(`${record}/`) || passing(trail[i])) continue;
    trail.length = i + 1;
    return trail[i];
  }
  trail.length = 0;
  return fallback;
}

export const GOING = "clinic:going";
/** Says that a page has been asked for by something other than a link, so the menu can answer at once. */
export const going = (href: string) => window.dispatchEvent(new CustomEvent(GOING, { detail: href }));
