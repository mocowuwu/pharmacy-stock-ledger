/**
 * The clinic's button looks. In a file of their own, without "use client":
 * a page rendered on the server gets a stand-in, not the text, when it imports
 * a plain value from a browser module, and the button loses its look.
 *
 * Thumb-sized on a touch screen, the size of the program it is drawn after
 * under a mouse.
 */
const base =
  "inline-flex min-h-11 items-center justify-center gap-1.5 text-sm font-medium whitespace-nowrap transition-[filter,background-color] disabled:pointer-events-none disabled:opacity-50 pointer-fine:min-h-9";
/** The one thing to press: Save, Schedule, Add Payment. */
export const primary = `${base} rounded bg-accent px-4 text-accent-contrast hover:brightness-110`;
/** Starts something new, at the left of the strip under the title. */
export const create = `${base} rounded-full bg-accent pr-4 pl-3 text-accent-contrast hover:brightness-110`;
export const outline = `${base} rounded border border-accent bg-surface px-4 text-accent hover:bg-accent-soft`;
/** Beside a primary button, to leave things as they were. */
export const neutral = `${base} rounded border border-field bg-surface px-4 text-foreground hover:bg-surface-2`;
/** Blue words, for the second thing on a line. */
export const plain = `${base} rounded px-2 text-accent hover:underline`;
export const danger = `${base} rounded border border-critical bg-surface px-4 text-critical hover:bg-critical-soft`;
export const iconButton =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-accent-soft hover:text-accent disabled:opacity-40 pointer-fine:h-8 pointer-fine:w-8";
/** The camera beside a search field. The pharmacy's button, in the clinic's outline. */
export const scanButton = "min-h-11 shrink-0 rounded! border-field! py-1.5! text-foreground! pointer-fine:min-h-9";
/** The body of a record or a form: one column down the middle of the page. */
export const column = "mx-auto flex w-full max-w-[52rem] flex-col gap-5 p-3 sm:px-5 sm:py-6";
