# Confi-D — the Android app

A phone window onto the pharmacy website, and -- on the one phone set up as
the **till** -- the till itself, which keeps selling when the pharmacy server
cannot be reached.

- **Management phones** *are* the website: staff sign in on the app's own
  screen, and it opens the website already signed in.
- **The till** never sends the cashier to the website. Signing in opens the
  app's own till, the same screen online and offline:
  - **online**, each sale is booked on the server the moment it is completed
    (`/api/device/sale`) and the receipt carries its real number -- no
    temporary number;
  - **offline**, the sale is kept on the phone under the pass with a temporary
    `OFF-…` number, and goes to the server as soon as it answers again.

  The website is still there from the device menu (**Buka aplikasi apotek**),
  for anyone who needs the rest of the system on that phone. Nothing but
  selling works offline -- no receiving, returns, voids or counts.

Tailscale is the network security: only devices on the pharmacy's tailnet can
reach the server. The app adds no login of its own beyond the normal staff
username and password.

## Attendance mode (Confi-D)

The third choice on the setup screen. An attendee account has no pharmacy
access at all: the phone talks only to `/api/attendance/*`, which the
installer publishes with Tailscale Funnel on port 8443, so attendees at other
clinics need no Tailscale. Everything lives in `src/attendance/` and one file,
`attendance.json` -- the till's files are never written on such a phone.

- Signing in sends the phone's name, model and Android ID with a fresh install
  id; the owner approves the phone under Attendance -> To review. One approved
  phone per person, one person per phone.
- Before the first check-in the person reads and ticks a notice that their
  location is recorded while on shift.
- Check-in and check-out take a position (`LocationReader.java`, Android's own
  LocationManager, no Play services) *and* a confirmation on screen. The server
  judges the position again and refuses a check-in outside the clinic's circle.
- While checked in, `DutyService.java` -- a foreground service of type
  `location`, with a notification that says so -- sends a position every few
  minutes (the clinic's setting). It is started and stopped by the app as the
  server reports the stretch open or closed; there is no background-location
  permission and no boot receiver. Phones that kill background apps
  aggressively (some Xiaomi, Oppo, Vivo) may need Confi-D exempted from battery
  optimisation, or the owner will see "no signal" flags.
- A check-in or check-out that cannot reach the server is queued in
  `attendance.json` and sent later, dated by `elapsedRealtime` on the same boot.

## Updating the app on a phone

Why installs hung, as measured on a Galaxy Note10 (Android 12, One UI 4.1)
with full logs, December 2026:

- Before Android installs a sideloaded app it asks Play Protect, and waits
  **17 s** for the answer (`verifier_timeout`).
- Play Protect checks the APK **on the phone**, and that check scales with the
  code size. The unshrunk 3.3 MB build (7 MB `classes.dex`) took 15-45 s and
  never answered in time; shrunk to about 1.1 MB it answers in 1-3 s. The
  release build is therefore shrunk (`build.gradle`, `proguard-rules.pro`) and
  must stay so.
- The **first** time Google sees a file that asks for sensitive permissions
  (ours does: location in the background, installing updates) it offers to
  scan it on its side ("Scan app"). That took about 30 s -- always past the
  limit. Once scanned, the same file passes in seconds, on a retry.
- Past the limit, Android logs "Verification timed out... Continuing with
  installation" -- and on that Samsung an install started through the
  installer screen (from Chrome, My Files, or our old fallback) **never
  resumes**: no result, no failure, "Installing..." for good. The same file
  pushed with adb installs after the same timeout. Integrity checks, Samsung's
  own checker and Google's developer verification all passed; none of them
  was the cause. An earlier note here blamed the installer screen waiting on
  the app it replaces; that was wrong.

So: keep the APK small, and when an install goes quiet, try the same file
again.

The app updates itself by downloading the APK and installing it through a
`PackageInstaller` session (`ApkInstaller.java`). On Android 12+ an app that
installed itself this way updates without a confirmation next time.

- **Confirmation while the person is elsewhere.** Android 10+ silently refuses
  to open a screen from the background, so when Android asks for confirmation
  it is also posted as a notification, "Pembaruan Confi-D siap dipasang --
  Ketuk untuk memasang". Without notification permission only the direct
  screen is tried.
- **Retry.** If the app is still running a minute after the commit (or after
  the confirmation was shown), it has not been replaced, so the install went
  quiet: a notification "Pemasangan belum selesai? -- Ketuk untuk mencoba
  lagi" commits the same file in a new session. The stuck session is left
  alone: it may still finish, and it does not block a new one. The retry's
  confirmation opens in a task of its own (`FLAG_ACTIVITY_MULTIPLE_TASK`):
  every confirmation intent looks alike to Android, and without it the stuck
  installer screen came back to the front and the new one never showed. At
  most two retries per download. Without notification permission (Android
  13+) the offer is a toast, and the person opens the download again.
- **Fallback.** If the confirmation screen cannot be opened, or the session
  fails for any reason other than the person saying no, the session is
  abandoned and the same file goes to the old installer screen.
- **One at a time.** A second tap while an update is under way is refused, and
  sessions left behind by an attempt that died are abandoned first -- never a
  committed one, which Android would abandon even while it waits for the
  person's confirmation.
- **Done.** Replacing an app stops it. `UpdatedReceiver.java` listens for
  `MY_PACKAGE_REPLACED`, clears the "ready to install" and retry
  notifications and posts "updated to vX", and the app's first screen after an
  update says it again (`confid:lastVersion` in localStorage).
- **The old path still applies once.** A phone installs an update with the
  code of the version it is running, so a phone on 1.0.4 installs 1.0.5
  through the old screen; the session path applies from the update after.
- **First install.** The server's install page says the same thing to someone
  installing from the browser: stuck after the scan, close it and open the
  downloaded file again.

Android developer verification is already running on that Note10 for
sideloaded apps (Google's "Android Developer Verifier"); it passed the app
every time in about 3 s.

## Which phones

Android 7.0 and later. The app runs inside the phone's WebView, which on
Android 7–9 is Chrome or "Android System WebView" from the Play Store; the app
needs Chrome 61 or later, which any phone that has updated since 2017 has. A
phone with an older WebView shows a notice with a Play Store button instead of
the app. The build, the polyfills and the CSS fallbacks that make Chrome 61
enough are listed in the root `CLAUDE.md`.

Android 7.0 and 7.1.0 do not trust Let's Encrypt, which issues the
`https://….ts.net` certificate, so the app carries the two ISRG roots itself
(`res/raw/`, `res/xml/network_security_config.xml`). Without them those phones
cannot reach the server at all. One gap remains: the in-app update download
goes through Android's download manager, which uses only the phone's own
roots, so on 7.0 it is expected to fail over https (not yet tried on a
device). If it does, install the update from a computer (`adb install -r`) or
download it over the plain `http://` LAN address.

## Getting it onto a phone

Staff download it from the website: **Aplikasi Android** in the menu (under
Pengaturan), open to everyone who signs in. That page shows the server
address the app asks for and walks through the install. Opened inside the
app, the same page updates it: the download goes straight to Android's
installer.

The APK comes from the GitHub release matching the server's version. The
release workflow builds it, signs it and attaches it as `apotek-android.apk`,
and the server fetches it once and serves it to phones over the tailnet
(`src/lib/app-download.ts`). A server that cannot reach GitHub can be given a
file instead: `APP_APK_PATH=/path/to/apotek-android.apk` in `.env.local`.

## Signing

Every release must be signed with the same key: Android installs an update
only over an app signed by the one before, and uninstalling to get round that
deletes unsent offline sales. Make the key once, on the owner's computer:

```bash
cd mobile
npm run signing-key
```

It is written to `~/.apotek-signing/`, outside the repository. **Back that
folder up**; a lost key cannot be recreated. Then give it to the release
workflow as repository secrets (needs the `gh` CLI, signed in):

```bash
npm run signing-key -- --upload
```

From the next tagged release on, the release carries `apotek-android.apk`.
Without the secrets the workflow skips the app with a warning rather than
signing it with a throwaway key.

## Building it yourself

Needs Android Studio (for the Android SDK and its bundled JDK 21) and Node.

```bash
cd mobile
npm ci
npm run apk
```

Without a signing key this makes `release/apotek-<version>-debug.apk`, for
trying things out: install it with `adb install -r` or by opening it on the
phone. It is signed with a development key, so it cannot update a
release-signed app (or be updated by one) without uninstalling first. With
the key (`source ~/.apotek-signing/signing.env` first) it makes the signed
`release/apotek-android.apk`.

The app is versioned with the pharmacy release it ships in (`../package.json`);
the Android version code is derived from it (0.1.8 -> 108), so every release
installs as an update.

The launcher icon is drawn as vectors in `android/app/src/main/res/drawable/`;
`resources/` holds the same capsule as SVG and renders the PNGs Android 7
needs (`resources/render-icons.sh`).

`npm run apk` finds a JDK 17–21 by itself, because Gradle 8 fails on newer Java
with an error that never mentions Java ("Unsupported class file major version").

Other scripts: `npm test` (the offline rules), `npm run typecheck`,
`npm run dev` (the app's screens in a desktop browser, with localStorage
standing in for the phone's storage).

## Setting up a phone

1. Install Tailscale and sign in to the pharmacy's tailnet.
2. Open the app. Enter the server address — the `https://….ts.net` address the
   control panel's remote-access section shows. A plain `http://` LAN address
   also works, but the website's camera scanner needs https.
3. Name the phone and choose **Till** (one phone, at the counter) or
   **Management** (everyone else). Management devices keep nothing on the phone.

The owner sees every device under Users → Devices, and can revoke a lost one.

## Selling online

The cashier signs in on the app's screen with their own password, through the
same `authenticate` as the website. On the till the answer includes a
**till session** -- an ordinary server session, kept in memory only -- and
every online sale is sent with both the device token and that session
(`X-Till-Session`). The cashier is the session's user, never a field in the
request. The server books the sale through `commitSale`, against the stock as
it is now, and refuses outright what it cannot book (a shortfall, an expired
lot, a price that changed since the copy, a total it would not charge):
nothing has left the shop yet, so nothing waits for review.

If the server does not answer within 12 seconds (or answers with a server
error), the till keeps the sale offline instead, with the same `clientId`, so
a sale that was booked but whose answer was lost is recognised as a duplicate
when it syncs.

A cashier who signed in offline is taken online by themselves when the server
is back: the password they typed is held in memory -- never on disk -- for one
online sign-in attempt, then dropped whether it worked or not. While the
server answers the till also sends anything queued at once and takes a fresh
copy every 15 minutes, which keeps prices current and the pass full.

## The offline rules

All of these are enforced on the phone, and checked again by the server when
the sales arrive (`src/lib/offline/replay.ts`) — the phone's copy is never the
record.

| Rule | Where |
|---|---|
| The till must reach the server once a day: each sync brings a 24-hour pass. | `src/lib/pass.ts` `checkPass` |
| The pass is timed on Android's monotonic clock, so changing the date does nothing; a reboot ends it; a clock turned back locks the till. | `src/lib/pass.ts` |
| "Now" offline is the server's time at the pass plus monotonic time since — used for expiry, receipts and the date the server books the sale on. | `offlineNow`, server `replayOfflineSale` |
| A pass caps the number (500) and value (Rp 50 juta) of offline sales. | `saleFitsPass`; server flags `over_pass_limit` |
| Offline sign-in only for someone who signed in online on this phone in the last 24 hours, holds `sales.create`, and was not on a temporary password. The phone keeps a PBKDF2 verifier, never the password. | `src/lib/signin.ts` |
| A suspended user or a changed password is forgotten at the next sync. | `reconcileUsers` |
| 5 wrong offline passwords lock sign-in for 15 minutes. | `recordFailure` |
| Expired stock is refused, judged on the pass's day, not the phone's. | `src/lib/till.ts` `batchesFor` |
| A sale can use only what the copy showed, minus what this phone already sold. | `usedByBatch` |
| Totals, FEFO and barcode parsing are the server's own code, bundled. | `@/lib/stock/totals`, `fefo`, `gs1` |
| The sale is written to disk (atomic write + fsync) before the receipt shows. | `recordSale`, `NativeBridge.writeFile` |
| Receipts carry a temporary `OFF-<device>-<seq>` number; the server gives the real one and keeps both. | `offlineNumber`; `sales.offline_number` |
| A sale rung online never gets one: it is booked at once and printed with its real number. | `src/lib/online.ts`, server `bookTillSale` |
| An online sale the server never answered is kept offline under the same `clientId`, so it books once. | `sellOnline`, `recordSale({ clientId })` |
| Online sales do not count towards the pass's limits. | `recordOnlineUsage`; server counts only `offline_number` sales |
| Sending a sale twice books it once. | server dedupes on `clientId` |
| A sale the server cannot book (stock gone since) is never dropped: it waits on Sales → Offline sales to review. | `offline_sale_reviews` |

## How the app and the website share the phone

The app's own screens are served from `https://localhost` inside the phone;
the website is served from the pharmacy server. Both run in the same WebView,
and both can use `window.PharmacyNative`, which the app installs
(`android/…/NativeBridge.java`):

| Method | |
|---|---|
| `elapsedRealtime(): number` | ms since boot, monotonic |
| `bootCount(): number` | `Settings.Global.BOOT_COUNT`, or -1 |
| `readFile(name): string \| null` | names must match `^[a-z]+\.json$` |
| `writeFile(name, content): boolean` | temp file, fsync, rename |
| `deleteFile(name): boolean` | |
| `print(jobName)` | Android print dialog for the current page |
| `ready()` | the first screen has drawn; the launch screen gives way |
| `appVersion(): string` | |
| `setServerOrigin(origin): boolean` | only from `https://localhost` |

The file methods refuse any page that is not `https://localhost` or the saved
server origin. Downloads a page starts (a report's CSV or Excel file, the app
update) go to Android's download manager with the session cookie and open
when finished (`AppDownloads.java`). The Back button first closes whatever is
open on top -- the payment sheet, the camera -- by asking the page
(`window.__pharmacyBack`), and never steps from the website back into the
app's sign-in screen. `LedgerWebViewClient` keeps that one server in the WebView,
opens every other link in the phone's browser, and sends a server page that
fails to load (or a Tailscale Serve 502/503/504) to the offline screen.

The website (`src/components/AppBridge.tsx`, active only when the user agent
contains `PharmacyLedgerApp/`) sends its own sign-in page to the app's, routes
`window.print()` to the phone, refreshes the till's copy every 15 minutes, and
shows a "server not answering → open the offline till" bar.

### Files (`src/storage-format.ts`)

| File | Written by | Holds |
|---|---|---|
| `device.json` | app | `{ deviceId, deviceName, role, serverUrl, deviceToken, deviceCode }` |
| `snapshot.json` | app, and the website's refresh | `{ receivedElapsed, bootCount, receivedWall, data: SnapshotResponse }` |
| `users.json` | app | `{ users: StoredUser[] }` — who may sign in offline |
| `queue.json` | app | sales waiting for the server |
| `history.json` | app | the last 200 sent sales, with their real numbers |
| `state.json` | app | offline sequence number, clock high-water mark, pass usage, sign-in lock |

The request and response shapes are `src/lib/offline/contract.ts` in the
server, imported by both sides.
