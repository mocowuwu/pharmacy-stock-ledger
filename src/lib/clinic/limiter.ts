import { ClinicError } from "./errors";

/**
 * How often one visitor may try something on the public pages.
 *
 * Kept in memory: the app is one process on one machine, and a restart that
 * forgets a few counts costs nothing. What must not be guessable has its own
 * lock in the database (`clientAccounts.lockedUntil`); this only slows a script
 * down before it gets there.
 */
const seen = new Map<string, number[]>();
const MAX_KEYS = 5000;

export function slowDown(key: string, max: number, minutes: number, now = Date.now()): void {
  const since = now - minutes * 60_000;
  const recent = (seen.get(key) ?? []).filter((at) => at > since);
  if (recent.length >= max) throw new ClinicError("slow_down");
  recent.push(now);
  seen.delete(key);
  seen.set(key, recent);
  // The oldest go first, so a flood of made-up keys cannot fill the memory.
  if (seen.size > MAX_KEYS) for (const old of seen.keys()) { seen.delete(old); if (seen.size <= MAX_KEYS) break; }
}
