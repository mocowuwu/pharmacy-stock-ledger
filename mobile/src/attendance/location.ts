/** One position from the phone, as a promise. */
import { native, type NativeLocation } from "../native";
import { randomId } from "../lib/id";
import type { Reading } from "./logic";

const waiting = new Map<string, (result: NativeLocation) => void>();

function install(): void {
  if (window.__confidLocation) return;
  window.__confidLocation = (id, result) => {
    const resolve = waiting.get(id);
    if (!resolve) return;
    waiting.delete(id);
    resolve(result);
  };
}

export type LocationOutcome = { ok: true; reading: Reading } | { ok: false; error: "permission" | "disabled" | "timeout" };

export function readLocation(timeoutMs = 30_000): Promise<LocationOutcome> {
  install();
  const id = randomId().replace(/-/gu, "").slice(0, 24);
  return new Promise((resolve) => {
    // The phone answers within timeoutMs; this is only a net under it.
    const net = setTimeout(() => {
      waiting.delete(id);
      resolve({ ok: false, error: "timeout" });
    }, timeoutMs + 10_000);
    waiting.set(id, (result) => {
      clearTimeout(net);
      if (!result.ok) {
        resolve({ ok: false, error: result.error });
        return;
      }
      resolve({
        ok: true,
        reading: {
          latitude: result.latitude,
          longitude: result.longitude,
          accuracy: result.accuracy,
          mock: result.mock,
          elapsed: result.elapsed,
          boot: result.boot,
          wall: result.wall,
        },
      });
    });
    native().requestLocation(id, timeoutMs);
  });
}

/**
 * Asks Android, then waits for the answer. While Android's question is up
 * the page has no focus; once it has focus again without the permission,
 * the person said no (or Android did not ask: "don't ask again").
 */
export async function ensureLocationPermission(): Promise<boolean> {
  const n = native();
  if (n.locationPermission() === "granted") return true;
  n.requestLocationPermission();
  let focusedWithout = 0;
  for (let i = 0; i < 240; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    if (n.locationPermission() === "granted") return true;
    if (i >= 4 && document.hasFocus()) focusedWithout += 1;
    else focusedWithout = 0;
    if (focusedWithout >= 6) return false;
  }
  return n.locationPermission() === "granted";
}
