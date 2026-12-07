# Getting it running in the clinic

**Start here: the installer.** It takes a machine with nothing on it to a
pharmacy the tills can open, in one command, and it brings its own PostgreSQL so
there is nothing to install by hand.

```
macOS    double-click  install-macos.command
Linux    sh install-linux.sh
Windows  double-click  install-windows.bat
```

It installs into `~/pharmacy` and touches nothing outside that folder.
Uninstalling is deleting it.

On macOS and Linux it needs no administrator password. **Windows is the
exception, twice.** The PostgreSQL binaries are built with MSVC and import
`vcruntime140.dll`, which Windows does not ship, so the installer installs the
Microsoft Visual C++ runtime system-wide before anything else — one prompt. The
firewall rule and the boot task want administrator rights too — a second prompt.
The runtime is shared and stays behind after uninstalling; it is Microsoft's,
versioned by them, and already present on most machines that have run a desktop
application. Nothing else survives deleting the folder.

The macOS path has been run end to end on a clean directory: PostgreSQL fetched
and checksum-verified, cluster created, application built, owner account seeded,
service registered, and a backup taken and restored with the ledger reconciling.
**The Windows path has now been run**, on Windows 11, end to end: runtime
installed, PostgreSQL fetched and checksum-verified, cluster created,
application built, owner account seeded, boot task and firewall rule
registered, and a backup taken and restored with the ledger reconciling. Seven
bugs were found and fixed doing it; see "Windows" at the end of this file.
Two things it does not yet prove: that the till reaches it across a real LAN
(this was a NAT'd VM), and that it survives a reboot. Do both before go-live.

**The Linux path is written but has not been run.** Expect to fix something;
the installer stops with a sentence rather than half-finishing.

On Windows the installer asks for administrator rights **twice** on a first
install — once for the Microsoft Visual C++ runtime, once for the firewall rule
and boot task — and the operator should click Yes to both. An upgrade after the
machine has rebooted asks a third time, to stop the pharmacy SYSTEM is running. It buys exactly two things: the
firewall rule that lets the till reach this machine, and the boot task that
reopens the pharmacy after a power cut. Clicking No still finishes the install
and prints the two commands to run by hand.

What it prints at the end is the part that matters: the owner's one-time
password, and the LAN address to open from the till. Write both down.

Afterwards, `~/pharmacy/pharmacy` is the control command — on Windows,
`%USERPROFILE%\pharmacy\pharmacy.cmd`, which is double-clickable:

```bash
~/pharmacy/pharmacy status         # is it running, and where to open it
~/pharmacy/pharmacy backup         # take a backup now
~/pharmacy/pharmacy check-update   # is a newer version published?
~/pharmacy/pharmacy update         # download and install the latest version
~/pharmacy/pharmacy logs           # the last 60 lines
~/pharmacy/pharmacy restart        # after editing .env.local
~/pharmacy/pharmacy disable        # stop it, and stop it starting on its own
~/pharmacy/pharmacy uninstall      # removes the software, keeps the records
```

`disable` is the hard off switch, not `stop`. `stop` comes back at the next
reboot or login -- that is what the boot task and the launch agent are for.
`disable` also removes that registration and shuts off the control panel
itself, so nothing on the machine can quietly turn the pharmacy back on. There
is no `enable`: the only way back is running the installer again, on this same
machine -- see "The control panel" below.

## The control panel

The same things with a face on them, for an owner who is not going to type any
of the above. On Windows the installer puts **Panel Kontrol Apotek** on the
Desktop and in the Start Menu; everywhere else it is `~/pharmacy/pharmacy-panel`.

Opening it starts a small server and opens one page in the default browser:
whether the pharmacy and the database are running, the address to type at the
till, the real path to the database, backups and logs with a button that opens
each in the file manager, and buttons for start, stop, restart and back up now.
It is in Indonesian, because the owner is who opens it.

It is a **panel over a service, not a launcher for one**. The boot task owns the
pharmacy so it returns after a power cut with nobody logged in; closing the page
stops nothing, and the panel's own process exits by itself once nobody has
looked at it for five minutes.

It is bound to `127.0.0.1` on a port chosen at random, behind a token minted per
launch and checked on every request, with a `Host` check against DNS rebinding
and `POST` required for anything that changes something. That is not
belt-and-braces: it is a page with a "stop the pharmacy" button on a machine
that also runs a browser. Nothing about it is reachable from the network, and it
needs no firewall rule.

After `pharmacy disable`, opening the panel shows one sentence saying so and
nothing else -- no status, no buttons, nothing that could turn the pharmacy back
on from here. That is deliberate: a disabled pharmacy with a working panel
beside it is not disabled, it is a pharmacy one click from being re-enabled by
the same person the disable was for. Re-run the installer to get the panel
back.

Adding nothing to `package.json` was a constraint, not a coincidence — it is
served by the Node the installer already brings.

Running the installer again over an existing install upgrades it: the database,
its records and the owner account are left exactly as they are.

### Updating

The panel's "Pembaruan" section, and `pharmacy check-update` / `pharmacy
update` from a terminal, are that same upgrade, automated: they download the
latest [GitHub release](https://github.com/mocowuwu/pharmacy-stock-ledger/releases)'s
source and run the installer against it, exactly as if you had copied a new
`pharmacy-stock-ledger` folder onto the machine and run the installer script
by hand. The database is backed up first, and the pharmacy is stopped for the
few minutes the install takes, then comes back up on its own.

`pharmacy check-update` only asks whether a newer version exists — it changes
nothing on the machine. It compares the installed app's `package.json`
version against the newest published release tag, so a release only shows up
as an update once its tag matches the version being released.

Publishing a release is a maintainer action, not something the installed
pharmacy does: push a tag like `v0.2.0` (matching the version bumped in
`package.json`) and `.github/workflows/release.yml` turns it into a GitHub
release. Nothing is built in that workflow — the installed pharmacies build
themselves, the same way a first install does — so the release just has to
exist, tagged, for GitHub to hand out a source archive.

---

# Doing it by hand

Everything below is the manual path, kept because it is what the installer
automates and what you fall back to when something about your machine is
unusual. The Docker path at the end is written but unverified.

Either way you need one machine that stays on. A mini PC in the back room is
the recommendation: when the internet drops, the till keeps selling. A cloud
server means a closed counter on the morning the connection fails.

---

## What you need

- **A machine that stays on.** A used mini PC is plenty — this is a few hundred
  items and a few dozen sales a day, not a busy website. 8 GB of memory is
  generous. An SSD matters more than the processor.
- **Node 22 or newer** and **PostgreSQL 18**.
- **A fixed address on the clinic network**, so the till machine can always find
  it. Either a static IP or a DHCP reservation on the router.
- **Somewhere for backups that is not that machine.** An external drive is
  enough to start, or set `BACKUP_RCLONE_REMOTE` to push each dump to Google
  Drive (or OneDrive, S3, ...) automatically -- see "Backing up to Google
  Drive" in README.md.

---

## Path A — plain Node and Postgres (tested)

*The installer above does all of this for you. This is the long way round.*

### 1. Install the two dependencies

On Ubuntu or Debian:

```bash
sudo apt update
sudo apt install -y postgresql-18 postgresql-client-18 nodejs npm git
```

On macOS:

```bash
brew install node postgresql@18
brew services start postgresql@18
```

### 2. Create the database and a user for the app

```bash
sudo -u postgres createuser --pwprompt pharmacy
sudo -u postgres createdb --owner pharmacy pharmacy
```

Write the password down; it goes in the next step and nowhere else.

### 3. Get the code onto the machine and install

```bash
git clone <wherever this repo lives> /srv/pharmacy
cd /srv/pharmacy
npm ci
```

### 4. Configure

Create `/srv/pharmacy/.env.local`:

```
DATABASE_URL=postgres://pharmacy:<the password>@127.0.0.1:5432/pharmacy
PHARMACY_TIMEZONE=Asia/Jakarta
SESSION_TTL_HOURS=12
```

**On plain HTTP.** The session cookie is marked HTTPS-only exactly when the
request that signs in arrives over HTTPS (Next's `x-forwarded-proto`, which a
proxy in front must set). Over plain `http://` on the LAN it is not, because a
browser would throw an HTTPS-only cookie away -- and that is a real reduction
in security, since the cookie then travels the network in the clear. On a small
wired clinic network with a password-protected router that is a defensible
trade. Putting a certificate in front of it is better; see "TLS" below.
`COOKIE_SECURE`, which older versions read, is ignored.

There is no session secret to set. Sessions are opaque random tokens stored as
hashes, so there is no key to generate, protect or lose.

### 5. Set up the database and create the owner

```bash
npm run db:migrate
npm run db:seed
```

`db:seed` prints the owner's username and a one-time password. **Write it down
now** — it is shown once and can only be replaced, never recovered.

### 6. Build and run

```bash
npm run build
npx next start -p 3000
```

Open `http://<the machine's address>:3000` from the till and sign in. You will
be asked to replace the temporary password immediately.

### 7. Make it start by itself

The pharmacy should not need anyone to run a command after a power cut. On
Linux, `/etc/systemd/system/pharmacy.service`:

```ini
[Unit]
Description=Pharmacy stock ledger
After=network.target postgresql.service
Requires=postgresql.service

[Service]
Type=simple
User=pharmacy
WorkingDirectory=/srv/pharmacy
ExecStart=/usr/bin/npx next start -p 3000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now pharmacy
```

### 8. The daily jobs — nothing to do

The supervisor runs them. There is no crontab to edit and **you should not add
one**: two schedulers racing to take the same backup is a question nobody can
answer at the moment it matters.

It used to be three cron lines at 01:00, 02:00 and 07:00. That was written for a
server, and this is usually a clinic PC — switched on in the morning and off at
closing, so nothing scheduled for one o'clock ever ran. On Windows it was worse:
there is no cron at all, so the jobs had never run once, and an installation
that looked healthy had no backups whatsoever.

The rule is now a gap rather than a clock: **each job runs when it has not run
for twenty hours**, checked shortly after startup and hourly after. A machine
switched on at eight runs them at eight; a VPS that never reboots runs them once
a day. Order is still alerts → backup → digest, because the digest reports on
the list the alert job has just reconciled.

Check them:

```bash
cat ~/pharmacy/logs/jobs.log     # what ran, and what failed
cat ~/pharmacy/jobs.json         # when each last ran
```

The control panel shows the last backup on its front page, which is the version
of this an owner will actually look at. A failed run says so rather than showing
a time — a date beside a backup that did not happen is worse than no date.

---

## Path B — Docker Compose (written, not verified)

If Docker is already on the machine this is fewer steps, but it has not been
built and run, so budget time for it to need a fix.

```bash
cp .env.example .env
# edit .env: set POSTGRES_PASSWORD, and COOKIE_SECURE=false for plain HTTP
docker compose up -d --build
docker compose exec app npm run db:seed    # once, for the owner account
```

The app container runs migrations at start. The database lives in a named
volume, `pgdata`, and is not published to the host — only the app reaches it.

---

## TLS, if you want it

Plain HTTP is a compromise. Three ways out, all fine for a clinic:

- **`pharmacy remote on`** — Tailscale, below. The least work of the three and
  the only one that also solves the counter being in another building.
- **Caddy in front**, with a certificate from a private CA you install on the
  till machines once. Caddy takes about five lines of config and renews nothing.
- **A real domain and Let's Encrypt**, if the machine is reachable from the
  internet — which for an on-premise install it usually should not be.

Neither is required to start. Get it running, use it, add TLS when you have a
quiet afternoon.

**One feature does need it.** Scanning a barcode with a phone's camera is only
offered over `https` (or on `localhost`): browsers refuse camera access to an
insecure page, and no server setting changes that. Over plain `http` on the LAN
the scan button is still there, and says so when tapped rather than failing
silently. Everything else -- including a USB scanner, which is a keyboard --
works either way. If the pharmacy runs the till on a phone, that
moves TLS from "nice" to "the reason the camera is missing".

---

## Reaching it from another building

Where the counter and the machine are not in the same place, the till needs a
route in. The two obvious ones are both wrong: a port forwarded on the clinic
router puts a pharmacy's dispensing records on the public internet, and a plain
LAN does not reach another building at all.

```bash
~/pharmacy/pharmacy remote on      # prints https://<machine>.<tailnet>.ts.net
~/pharmacy/pharmacy remote off     # back to the LAN shape
```

or the button on the control panel, which is where the owner already is.

It needs [Tailscale](https://tailscale.com/download) installed on this machine
and signed in. The command will not sign in for you — that is an account
credential — but it says so plainly rather than failing.

The control panel carries a step-by-step walkthrough under the remote-access
button (**Panduan Tailscale**), in Indonesian, that ticks each step off against
what `tailscale status` actually reports: installed, signed in (and as whom),
MagicDNS and HTTPS certificates on, other devices on the tailnet. If
`tailscale serve` stops to ask for Serve/HTTPS to be approved for the tailnet,
the panel shows the approval link it printed rather than hanging.

What it does:

- `tailscale serve` puts a **real HTTPS certificate** in front of the app, so
  the session cookie is HTTPS-only there and the phone camera scanner works;
- the app is rebound to **127.0.0.1**, so nothing on the clinic network can
  reach it at all and the firewall rule stops mattering;
- the address becomes a name on your tailnet, which is what the till types.

This is not a hole in a router. A tailnet is WireGuard between devices you have
explicitly added, so done this way the deployment is **more** private than the
LAN one it replaces. Tailnet ACLs can narrow it further; the pharmacy's own
sign-in remains the control either way.

If HTTPS certificates are not enabled for your tailnet (a switch in the
Tailscale admin console), it falls back to `http://100.x.y.z:3000` and says so.
That is still WireGuard-encrypted end to end — it is the certificate that is
missing, not the encryption — but the cookie stays non-secure and the camera
scanner stays unavailable, so it is worth enabling.

**What it costs, said plainly:**

- **Every till needs Tailscale installed and signed in.** That is the real
  operational price of this choice and it should not be a surprise on the first
  morning.
- **The counter now depends on the internet** — the clinic's, and the till's.
  `GO-LIVE.md` chose an on-premise machine precisely so that "when the internet
  drops, the till keeps selling". With the counter in another building that is
  no longer available, and the parallel-run habit from go-live step 7 stops
  being a rehearsal and becomes the fallback for that morning. Keep paper.
- **Do not let the machine sleep**, or the counter in the other building simply
  stops: `powercfg /change standby-timeout-ac 0`.

If the counter and the machine *are* in the same building, do not use this. A
cable or a cheap access point is more reliable than anybody's internet.

---

## Before real data goes in

Prove the backup works. This is step 0 of `GO-LIVE.md` and the one people skip:

```bash
npm run backup
npm run restore -- backups/pharmacy-<date>.dump
DATABASE_URL=postgres://127.0.0.1:5432/pharmacy_restore_test npm run check-ledger
```

The third command is the one that matters — it proves the restored ledger still
reconciles, rather than that files copied.

A new install opens on a sample pharmacy for the owner to practise on. Then
follow `GO-LIVE.md`: settings, accounts, clear the demo data, catalogue entry,
count, parallel run -- clearing comes first, because it empties the catalogue.

---

## If something goes wrong

| Symptom | Cause |
|---|---|
| Sign-in silently fails, or signs out on the next click | A version before 1.0.7 with `COOKIE_SECURE=true`, reached over plain HTTP. The cookie is set and immediately dropped; update |
| `ECONNREFUSED` on start | Postgres is not running, or `DATABASE_URL` names the wrong host |
| Works locally, not from the till | The app is bound to localhost, or the machine's firewall is blocking 3000 |
| Sales fail with a duplicate key | Two app instances against one database. There should be exactly one |
| Times and expiry dates look a day out | `PHARMACY_TIMEZONE` and the Settings timezone disagree with where you are |

---

## Windows

The installer now covers Windows: `install-windows.bat` finds or fetches Node,
then runs the same `installer/main.mjs` that macOS and Linux run. What is
Windows-specific lives in `installer/windows.mjs` and `installer/bootstrap.ps1`.

**It has now been run on Windows 11**, in a snapshotted VM, and reaches
"Installed" with the pharmacy serving, the boot task registered as SYSTEM at
system start-up, and the firewall rule in place. Seven bugs were found doing
it. Three were Windows-only:

- **The Microsoft Visual C++ runtime is not on a clean Windows**, and every
  PostgreSQL binary here imports `vcruntime140.dll`. `initdb` died with
  `0xC0000135`, surfaced as the bare number 3221225781. The machine check now
  installs the runtime first. This is the one thing installed outside the
  pharmacy folder.
- **`spawn` cannot run `npm.cmd`.** Since the fix for CVE-2024-27980, `spawn`
  with `shell: false` refuses a `.cmd` outright with `EINVAL`. npm is now run
  as a script under the Node already running the installer — no shell, so
  nothing re-parses a path containing a space.
- **The Windows checksum file is `certutil` format**, with a header line before
  the hash. The anchored regex matched nothing, so every Windows install
  downloaded PostgreSQL unverified and blamed the publisher for it.

Two more were Windows-only but only appear after the machine has rebooted once,
when the pharmacy belongs to SYSTEM and the operator's installer cannot touch
it:

- **An upgrade could not stop the running pharmacy.** `schtasks /End` and
  `pg_ctl stop` are both refused, both failures were swallowed, and the install
  then died on `could not open log file ... Permission denied` — the running
  server still holding it. It now elevates to stop it, and says why.
- **`pharmacy status` reported the database down while it was serving.**
  `pg_ctl status` cannot inspect a SYSTEM-owned process and reports "no server
  running". Worse, `backup` believed it and would start a second postmaster
  over a live one. The postmaster's PID file is now consulted, which still
  distinguishes *our* server from any other.

The remaining two were latent on every platform and Windows merely got there
first: the database password was written in step 5 but the cluster created in
step 3, so any failure in between left an install nothing could ever
authenticate against; and `package-lock.json` was out of sync, making `npm ci`
impossible on a clean checkout anywhere.

Still unproven: reaching it from a till across a real LAN (the first run was a
NAT'd VM), and surviving a reboot.

### What it does that the other platforms do not

- **Opens the firewall.** This is the one that wastes an afternoon. The app
  already listens on every interface, so it works perfectly in a browser on the
  machine itself and is invisible from the till — Windows Defender Firewall
  drops the inbound connection with no error anywhere. The till just spins. The
  installer adds an inbound TCP allow rule for the app port on the private and
  domain profiles.
- **Registers a boot task**, `PharmacyStockLedger`, via `schtasks`. It runs at
  startup as SYSTEM, so the pharmacy comes back after a power cut with nobody
  in the building. The task runs `pharmacy-service.cmd`, a wrapper that loops —
  that loop is the `Restart=always` the systemd unit gets for free.
- **Asks for administrator rights.** Both of the above need it, so they are
  done together behind a single UAC prompt. Decline it and the install still
  completes, falling back to a per-user task that starts at *logon* rather than
  at boot, and printing the two commands to finish by hand.

  A first install prompts once more before that, for the Microsoft Visual C++
  runtime, and an upgrade on a machine that has rebooted prompts again to stop
  the pharmacy SYSTEM is running. Both are separate prompts because both are
  separate elevations; neither can be folded into the one above, which happens
  at the end.

### Things to check on that first run

- **The network profile must be Private.** The firewall rule covers private and
  domain, not public. A clinic Wi-Fi first joined as "Public" will still block
  the till, and nothing in the app can tell.
- **A path with a space** — `C:\Users\Apotek Sehat\pharmacy` — is the normal
  case, not the edge case. Every generated script quotes for it; that quoting is
  the first thing to distrust if something fails to start.
- **SmartScreen.** An unsigned `.bat` may warn. The operator clicks *More info
  → Run anyway* once. Removing that needs a code-signing certificate at a few
  hundred dollars a year, rarely worth it for one clinic.
- **Antivirus holding a file open** mid-copy, during `npm ci` or the build.
  This is the classic Windows install failure and it reads as a corrupt file
  rather than as a lock.
- **PostgreSQL is x64-only** here, so on an ARM Windows machine the installer
  runs the whole stack as x64 under Windows' own emulation (it fetches an x64
  Node too, and ignores a native ARM one). No setting is needed.
- **The install directory must be a local disk.** A network folder or a mapped
  drive is refused: PostgreSQL needs fsync semantics a share does not give, and
  the boot task runs as SYSTEM, which cannot see a per-user mapped drive at all.
  Running the installer *from* a share is fine — only the destination matters.
- **Windows 7 / 8**: The native installer requires Windows 10 or 11 because Node
  20+ and PostgreSQL 18 require modern Windows APIs. If this machine must stay on
  Windows 7 without wiping or upgrading the OS, see `WINDOWS-7.md` for running the
  server inside a lightweight headless VirtualBox VM.

The manual path above also works on Windows, and remains the fallback. It is
longer, not worse.

# The hosted demo (Vercel + Supabase)

A private copy for showing the app, separate from every clinic. It runs the
real rules on the sample pharmacy, shows a **Demo** label on every screen, and
sends no email (`DEMO_MODE=1`).

**It follows releases, not `main`.** Publishing a tag runs
`.github/workflows/release.yml`, which also force-moves the `demo` branch to
that commit. Vercel builds `demo` and ignores every other branch
(`ignoreCommand` in `vercel.json`). To roll the demo back, push an older tag
there: `git push --force origin v0.1.5:refs/heads/demo`.

## One-time setup

1. **Supabase**: create a project in Singapore (ap-southeast-1). Under
   Connect, copy two strings: the **transaction pooler** (port 6543) and the
   **direct** or **session pooler** connection (port 5432).
2. **Load it once, from this machine**, against the 5432 string:

   ```
   DATABASE_URL='postgres://…:5432/postgres' npm run db:migrate
   DATABASE_URL='postgres://…:5432/postgres' npm run db:seed    # prints the owner's temporary password once
   DATABASE_URL='postgres://…:5432/postgres' npm run db:demo
   DATABASE_URL='postgres://…:5432/postgres' npm run db:lock-data-api
   ```

   The last line matters. Supabase serves every table in `public` over its
   web API to anyone holding the anon key, unless row-level security is on.
   The app connects as the table owner, which RLS does not restrict, so
   switching it on with no policies costs the app nothing and leaves the web
   API with no rows to show. Every Vercel build runs it again.

3. **Create the branch** once, from the first commit that carries this
   setup (v0.1.6 does not): `git push origin <commit>:refs/heads/demo`.
   Every release after that moves it on its own.
4. **Vercel**: Add New → Project → import `mocowuwu/pharmacy-stock-ledger`.
   Settings → Git → Production Branch: `demo`.
5. **Link the database without copying a password**: in Supabase, open the
   project → Project Settings → Integrations → Vercel → connect it to the
   Vercel project. That writes `POSTGRES_URL` into Vercel for you, and the app
   reads it when `DATABASE_URL` is absent. (Pasting the pooler string into
   `DATABASE_URL` by hand works too.)
6. Add these in Vercel → Settings → Environment Variables:

   | Name | Value |
   | --- | --- |
   | `DATABASE_MAX_CONNECTIONS` | `2` |
   | `CRON_SECRET` | a long random string (`openssl rand -hex 32`) |
   | `DEMO_MODE` | `1` |
   | `PHARMACY_TIMEZONE` | `Asia/Jakarta` |

   Then deploy. The build migrates first (`npm run build:vercel`) and fails
   rather than build against no database.

Nightly alerts run at 01:00 WIB from the cron in `vercel.json`. The Supabase
free tier pauses a project after a week with no activity, and that nightly
call counts as activity. There is no backup job and no daily email on the demo.
