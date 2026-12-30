/**
 * The booking site's buttons and cards, softer than the clinic's own screens:
 * the original's client pages are pastel and round. Without "use client", for
 * the same reason as the clinic's `styles.ts`.
 */
const base = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-4 text-[0.9375rem] font-medium whitespace-nowrap transition-[filter,background-color] disabled:pointer-events-none";
export const primary = `${base} bg-(--button) text-(--button-ink) hover:brightness-95 disabled:bg-accent-soft disabled:text-muted`;
export const outline = `${base} border border-line bg-surface text-foreground hover:bg-accent-soft disabled:opacity-50`;
export const plain = `${base} px-2! text-accent underline underline-offset-4 hover:no-underline disabled:opacity-50`;
export const danger = `${base} border border-critical bg-surface text-critical hover:bg-critical-soft disabled:opacity-50`;
export const iconButton = "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-foreground hover:bg-accent-soft disabled:opacity-30";
export const card = "rounded-xl border border-rule bg-surface";
/** What was chosen and the one button to go on, at the foot of the page. */
export const bar = "sticky bottom-0 z-10 -mx-4 mt-auto rounded-t-xl border-t border-rule bg-surface px-4 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-2px_12px_rgba(26,13,48,0.09)] sm:mx-0 sm:border-x";
