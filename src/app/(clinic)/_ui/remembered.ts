"use client";

import { useSyncExternalStore } from "react";
import { recall, remember, type Kept } from "@/lib/ui/remember";

/**
 * Kept in this browser, apart for each person and clinic: two people share a
 * desk, and one clinic's staff are not another's.
 */
let owner = "";
const CHANGED = "clinic:remembered";
const today = () => new Date().toDateString();
const read = (name: string) => { try { return localStorage.getItem(`${owner}.${name}`); } catch { return null; } };
function write(name: string, value: string) {
  try { localStorage.setItem(`${owner}.${name}`, value); } catch { /* private browsing: nothing is remembered */ }
  window.dispatchEvent(new Event(CHANGED));
}
const screens = (): Kept => { try { return JSON.parse(read("screens") ?? "{}") as Kept; } catch { return {}; } };

let last: string | null = null;
/** Called by the top bar on every address somebody reaches. */
export function arrived(who: string, url: string) {
  owner = `clinic.kept.${who}`;
  write("screens", JSON.stringify(remember(screens(), url, last, today())));
  last = url;
}

const subscribe = (again: () => void) => {
  window.addEventListener(CHANGED, again);
  return () => window.removeEventListener(CHANGED, again);
};

/** A menu link that leads to the screen as it was left. */
export function useRecalled() {
  // One string for the lot, so React can tell when something has changed.
  const kept = useSyncExternalStore(subscribe, () => read("screens") ?? "{}", () => "{}");
  const parsed = JSON.parse(kept) as Kept;
  return (href: string) => recall(parsed, href, today());
}

/** A small choice that is not in the address, such as how a list is sorted. */
export function useRemembered(name: string) {
  const value = useSyncExternalStore(subscribe, () => read(name), () => null);
  return [value, (next: string) => write(name, next)] as const;
}
