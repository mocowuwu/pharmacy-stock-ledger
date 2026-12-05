/**
 * The Android side, as JavaScript sees it: `window.PharmacyNative`, a
 * `@JavascriptInterface` object added by `NativeBridge.java`.
 *
 * Calls are synchronous (the WebView blocks the page for the duration), which
 * is what lets "write the sale, then show the receipt" be two plain lines.
 *
 * Outside the Android app -- `npm run dev` in a desktop browser -- a stand-in
 * backed by localStorage is used so the screens can be worked on. It is not a
 * security boundary and is never used on a phone: the real object is present
 * before the first line of the shell runs.
 */

export interface PharmacyNative {
  /** SystemClock.elapsedRealtime(): ms since boot, monotonic, unaffected by the date setting. */
  elapsedRealtime(): number;
  /** Settings.Global.BOOT_COUNT; -1 if the phone does not report it. */
  bootCount(): number;
  /** File contents, or null when absent. Names must match /^[a-z]+\.json$/. */
  readFile(name: string): string | null;
  /** Atomic: temp file, fsync, rename. False when refused or failed. */
  writeFile(name: string, content: string): boolean;
  deleteFile(name: string): boolean;
  /** Prints the WebView's current page through Android's print dialog. */
  print(jobName: string): void;
  appVersion(): string;
  /** The first screen has drawn; the launch screen may give way. */
  ready(): void;
  /** Tells the native side which origin may stay in the WebView. Only from https://localhost. */
  setServerOrigin(origin: string): boolean;

  // Confi-D attendance. Location is given to the app's own pages only.
  /** Android's ANDROID_ID: per app and per phone, what the owner sees to tell phones apart. */
  hardwareId(): string | null;
  /** "Samsung SM-A125F". */
  deviceModel(): string;
  locationPermission(): "granted" | "denied";
  /** Shows Android's question; ask locationPermission() again for the answer. */
  requestLocationPermission(): void;
  /** Answers through window.__confidLocation(id, result). */
  requestLocation(id: string, timeoutMs: number): void;
  /** Starts the on-shift notification and the position sent every few minutes. */
  startDuty(json: string): boolean;
  stopDuty(): void;
  dutyRunning(): boolean;

  // The app under its package name before registration with Google, which
  // Android keeps installed beside this one until the person removes it.
  legacyAppInstalled(): boolean;
  openLegacyApp(): boolean;
  /** Its App info screen, where Android offers Uninstall. */
  showLegacyAppInfo(): boolean;
}

/** One reading from `requestLocation`. Clock values as in `elapsedRealtime`/`bootCount`/`Date.now`, at the reading. */
export type NativeLocation =
  | {
      ok: true;
      latitude: number;
      longitude: number;
      accuracy: number;
      mock: boolean;
      elapsed: number;
      boot: number;
      wall: number;
    }
  | { ok: false; error: "permission" | "disabled" | "timeout" };

declare global {
  interface Window {
    PharmacyNative?: PharmacyNative;
    __confidLocation?: (id: string, result: NativeLocation) => void;
  }
}

function browserStandIn(): PharmacyNative {
  const prefix = "pharmacy-native:";
  // A fresh "boot" per browser session, so the pass behaves as on a phone that
  // was restarted when the tab is closed.
  let boot = Number(sessionStorage.getItem(`${prefix}boot`) ?? "0");
  if (!boot) {
    boot = Math.floor(Math.random() * 1_000_000) + 1;
    sessionStorage.setItem(`${prefix}boot`, String(boot));
  }
  const origin = Number(sessionStorage.getItem(`${prefix}origin`) ?? "0") || Date.now();
  sessionStorage.setItem(`${prefix}origin`, String(origin));
  return {
    elapsedRealtime: () => Date.now() - origin,
    bootCount: () => boot,
    readFile: (name) => localStorage.getItem(prefix + name),
    writeFile: (name, content) => {
      localStorage.setItem(prefix + name, content);
      return true;
    },
    deleteFile: (name) => {
      localStorage.removeItem(prefix + name);
      return true;
    },
    print: () => window.print(),
    appVersion: () => "dev",
    ready: () => undefined,
    setServerOrigin: () => true,
    hardwareId: () => {
      let id = localStorage.getItem(`${prefix}hardware`);
      if (!id) {
        id = Math.random().toString(16).slice(2, 18).padEnd(16, "0");
        localStorage.setItem(`${prefix}hardware`, id);
      }
      return id;
    },
    deviceModel: () => "Browser",
    locationPermission: () => "granted",
    requestLocationPermission: () => undefined,
    // The browser's own geolocation, answered the way the phone answers.
    requestLocation: (id, timeoutMs) => {
      const answer = (result: unknown) => window.__confidLocation?.(id, result as never);
      if (!navigator.geolocation) {
        answer({ ok: false, error: "disabled" });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (p) => {
          const now = Date.now();
          answer({
            ok: true,
            latitude: p.coords.latitude,
            longitude: p.coords.longitude,
            accuracy: p.coords.accuracy,
            mock: false,
            elapsed: now - origin,
            boot,
            wall: now,
          });
        },
        (e) => answer({ ok: false, error: e.code === 1 ? "permission" : "timeout" }),
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
      );
    },
    startDuty: () => {
      sessionStorage.setItem(`${prefix}duty`, "1");
      return true;
    },
    stopDuty: () => sessionStorage.removeItem(`${prefix}duty`),
    dutyRunning: () => sessionStorage.getItem(`${prefix}duty`) === "1",
    // Set "pharmacy-native:legacy" to "1" in localStorage to see the notice.
    legacyAppInstalled: () => localStorage.getItem(`${prefix}legacy`) === "1",
    openLegacyApp: () => false,
    showLegacyAppInfo: () => {
      localStorage.removeItem(`${prefix}legacy`);
      return false;
    },
  };
}

let cached: PharmacyNative | null = null;

export function native(): PharmacyNative {
  if (cached) return cached;
  cached = window.PharmacyNative ?? browserStandIn();
  return cached;
}

export function isInsideApp(): boolean {
  return typeof window !== "undefined" && window.PharmacyNative !== undefined;
}
