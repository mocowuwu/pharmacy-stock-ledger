@AGENTS.md

# Pharmacy Stock Ledger — working notes

Inventory and dispensing for a clinic pharmacy in Indonesia, one business with one
or several clinics. Intended for live daily use, not a demo.

**Design:** https://claude.ai/code/artifact/33cae6a2-5954-4f39-93a0-d6e83284d249
**Plan:** `~/.claude/plans/indonesia-not-right-now-moonlit-adleman.md`

## Rules that are not negotiable

These each exist because of a specific way inventory systems fail. Do not
relax one without saying so explicitly.

- **Items never hold a quantity.** Stock lives on batches; on-hand is derived.
- **The ledger is append-only.** No UPDATE, no DELETE on `stock_movements`.
  Write the movement first, then move the batch, in one transaction.
- **Expired batches are refused at the till.** Refused, not warned about, and
  not overridable by any permission.
- **Nothing is deleted.** Items archive, sales void, users suspend, batches
  deplete or get disposed. There is no purge anywhere, including for the audit
  log — pharmacy records carry multi-year retention requirements.
- **Document numbers are allocated under `lockNumberSeries`** in
  `src/lib/stock/numbering.ts`. Every series -- sales, returns, disposals,
  counts -- reads the day's highest number and adds one, which two simultaneous
  transactions do identically; the unique index then refuses the loser, and the
  cashier sees an opaque database error instead of a receipt. The advisory lock
  makes that a queue. Take it as late as possible, immediately before the insert.
  Ask `seriesAt(column, clinic)` in the read: one series for the business, or one
  for each clinic while they are kept separate. The unique indexes are on the
  number *and* its clinic, so a number alone names a document only inside one.
- **The name, description and timezone are the owner's, not the code's.** The
  sidebar, the sign-in screen and the receipt read `settings.businessName` and
  fall back to the i18n string only when it is blank. The timezone is any IANA
  zone, with the three Indonesian ones pinned.
- **The demo catalogue ships and stays until the owner clears it.** A system
  that opens on an empty screen teaches nobody the till. `resetDemoData` in
  `src/lib/dal/maintenance.ts` is the one destructive operation in the project,
  owner-only and behind a typed phrase; accounts, settings, tax rates and the
  audit log survive it. The installer loads it (`npm run db:demo`) only when
  that run created the owner, and `demo-data.ts --first-run` refuses any
  database holding items, sales or suppliers or whose audit log records a
  clear -- an update must never bring the samples back. Clearing empties the
  whole catalogue, so it comes *before* real items are entered, never after.
- **The SMTP password never reaches the browser.** The settings screen is told
  whether one is stored, never what it is, and a blank field means "keep it".
  It is stripped from the audit log too -- a log that records a secret is a
  second place the secret lives.
- **Money is `BIGINT`, in whole rupiah.** An `INT` column overflows around
  Rp 2.1 billion, which this business passes in under a year.
- **Every write carries a user id.** No system actions, no shared logins.
- **Critical alerts cannot be snoozed.** Expired stock stays on screen until it
  is off the shelf. `canSnooze` in `src/lib/alerts/rules.ts` is the gate.
- **Two alert rules are facts; four are the pharmacy's to set.** Expired stock
  on the shelf and an empty shelf always fire, always critical. What counts as
  expiring urgently or soon, as low, as dead stock -- the windows, whether each
  rule is on, and whether it is graded warning or notice -- is set on
  `/alerts/rules` by whoever holds `alerts.configure`, a permission of its own:
  not `settings.manage`, and not the `alerts.manage` that marks an alert as
  handled. A configurable rule can never be graded critical, and nothing stored
  can name a critical rule: reading goes through `resolveAlertRules`, saving
  through `refusalToSaveAlertRules`, and `canSnooze` decides by rule, not by
  the severity on the row. A switched-off expiry rule hands its batches to the
  next rule out rather than dropping them. The values live on the settings row
  (`alert_rules`, null meaning the defaults), but `updateSettings` never writes
  them -- `saveAlertConfig` in `src/lib/alerts/config.ts` does, and the save
  reruns the alert job so the list reflects it at once.
- **"Low" has one definition, the alert job's.** An item is low at or below its
  own minimum, or the pharmacy's default minimum when it has none
  (`lowStockDefaultPoint`, 0 = off), or when the shelf would not last
  `lowStockCoverDays` at the rate the ledger shows it sold over the last 30
  days. The dashboard's stock-health widget counts live alerts instead of
  working "low" out again, so the two cannot disagree.
- **An `expired` batch status is sticky.** Without that, any later movement
  would flip the batch back to `active` and put expired stock on sale again.
- **Sales go through `commitSale`** in `src/lib/stock/sale.ts`, which allocates
  every line before writing anything -- a shortfall on the last line must not
  leave earlier lines half-committed.
- **Selling past the books is a debt, never a negative batch.** With
  `settings.allowNegativeStock` on (off by default), the units no batch holds
  become a sale line with no `batch_id` and a `stock_debts` row. On-hand is the
  batches less what is owed, so a shelf reads minus. `applyMovement` pays open
  debts, oldest first, out of any sellable stock that arrives, as ordinary sale
  movements (`stock_debt_fills` says which batch paid). Never for psikotropika
  or narkotika (`NEGATIVE_RESTRICTED_CLASSES`), and never while expired units
  of the item are on the shelf. Such a line cannot be returned until it is paid.
- **All stock changes go through `applyMovement`** in `src/lib/stock/ledger.ts`.
  Nothing else may write `batches.qty_remaining`. Receiving creates the batch
  holding nothing and fills it with a movement, so the ledger accounts for every
  unit a batch has ever held.
- **Returned medicine is quarantined, not restocked** — and never restocked at
  all for `keras`, `owa`, `psikotropika`, `narkotika`, enforced in code rather
  than by the settings toggle. It comes back as a *child batch* of the lot it
  went out on (`batches.parent_batch_id`), so the units stay counted and
  traceable without being sellable.
- **A sale that has been returned cannot be voided.** A void puts every unit
  back in its batch; on top of a return, the same medicine would be booked in
  twice. `reverseSale` refuses, and the sale screen stops offering the void.
- **A disposal is a loss; an adjustment is a correction.** They are separate
  tables and separate movement types because conflating them destroys the
  expiry-loss report, which is what tells the owner they are over-ordering.
- **A stock count posts the difference the counter found, not the number they
  wrote down.** If anything moved between the sheet and the post, applying the
  difference leaves that sale intact; writing the counted figure onto the batch
  would silently erase it. Stock is meant to be frozen during a count -- this is
  what happens when it wasn't.
- **Only terminal statuses can be forced** through `applyMovement`'s
  `setStatus` (`quarantined`, `expired`, `disposed`). Nothing may push a batch
  back to `active` that way; that is the hole the sticky-status rule closes.
- **Count differences are valued in their own report, and nowhere else.**
  `countDifferences` in `src/lib/reports/queries.ts` prices each count
  adjustment at its batch's cost, short and over kept apart. It is behind
  `reports.financial` and reaches neither gross profit nor expiry loss: a
  difference is not always a loss.
- **Margin reads `sale_lines.unit_cost_snapshot`, never the batch.** That column
  is why last month's margin does not move when this month's delivery costs
  more. A report that joins `batches` for cost has undone it.
- **`reports.movements` is the fraud report and holds no money.** It reads the
  signed `stock_movements.qty_delta` -- positive in, negative out -- per item,
  and every row names the person and the document behind it. It sits on the
  `reports.sales` side of the split deliberately: the manager who should be
  checking that what left the shelf matches what was rung up works on the shop
  floor, and cost prices are not needed to do it.
- **`reports.sales` shows what sold; `reports.financial` shows what it cost.**
  The split is deliberate and off for managers by default, so cost prices and
  margins need not be visible on the shop floor. `REPORT_PERMISSION` in
  `src/lib/reports/catalogue.ts` is the map, and the CSV route re-checks it --
  a route handler is as exposed as a page.
- **A report day is a day in the pharmacy's timezone.** `localDate()` in
  `src/lib/reports/queries.ts`; casting a `timestamptz` to a date in UTC files
  an early-morning Jakarta sale under the previous day.
- **There is exactly one owner, and they cannot be suspended, demoted or
  stripped.** Nobody above them could rescue the account -- recovery is
  `scripts/reset-password.ts` on the machine the database runs on. Nobody may
  suspend themselves either. Both refusals live in `src/lib/accounts/rules.ts`.
- **The owner issues a temporary password and never learns the working one.**
  Shown once at creation or reset, never stored readably, never recoverable --
  only replaceable. That is what lets a sale be attributed to the cashier who
  rang it.
- **A module switch is a courtesy, never a control.** `src/lib/catalogue/modules.ts`
  hides menu entries and entry points; it never refuses a request, never hides
  data already recorded, and never gates a safety rule. Permissions are the
  control. A switched-off screen is still reachable by URL and still works.
- **Only the owner manages the owner.** `users.manage` can be granted to a
  manager; it must not reach the owner's account. Editing, resetting or
  signing out the owner is refused for anyone else (`refusalToManage` in
  `src/lib/accounts/rules.ts`) -- a reset would otherwise hand a manager the
  owner's temporary password and, with it, the one account nobody can suspend.
- **Account passwords are never shown, anywhere -- including the control
  panel.** The panel's "Kata sandi" section and `pharmacy passwords` show the
  database password (the installer's, the machine's) and list accounts; for an
  account they can only issue a new temporary password, through
  `scripts/account-reset.ts`, the same code `reset-password.ts` uses. The SMTP
  password stays off the panel too: it is a browser.
- **The session cookie is `secure` exactly when the request came over HTTPS**
  (`cookieSecureFor` in `src/lib/auth/session.ts`, from `x-forwarded-proto`).
  A server-wide COOKIE_SECURE broke a clinic that `pharmacy remote on` had
  switched to `true` while its PC still used `http://<ip>:3000`: Chrome threw
  the cookie away, so every click after sign-in, the app download included,
  went back to the sign-in screen. The variable is no longer read.
- **The Settings timezone is the one the process works in.** Reading or saving
  the settings row calls `adoptPharmacyTimezone`; `PHARMACY_TIMEZONE` in
  `.env.local` is only the fallback before the row is read. Without it the till
  and receipts ran on the installer's Asia/Jakarta while reports followed
  Settings.
- **The cloud backup's rclone config lives in the install folder**
  (`installer/cloud.mjs`), because on Windows the daily job runs as SYSTEM and
  would never see a config in the owner's profile. It is pointed at only when
  the destination is ours, so a hand-made remote is never shadowed.
- **An update is not done until the new version is on disk.** The updater
  unpacks releases under `<install>/downloads/`, and a copy filter that tested
  absolute paths skipped every file: every update through v0.1.4 rebuilt the
  old version and reported success. `sourceFilter` in `installer/lib.mjs`
  matches paths inside the release only, and `applyUpdate` refuses to report
  success unless `package.json` shows the downloaded version.
- **A failed upgrade puts the previous version back.** `main.mjs` moves the old
  app folder to `app-previous` before installing, and restores and restarts it
  if anything up to the migrations fails. Before that, a dropped connection
  mid-build left a pharmacy that would not even start.
- **The build never touches the network for fonts.** They are bundled in
  `src/app/fonts/` and loaded with `next/font/local`. `next/font/google`
  fetched them during `next build`, which runs on the clinic's machine at
  every update, and failed the build whenever Google was unreachable.
- **Imported sales history is not a sale.** `history_imports` and
  `history_sale_lines` (`src/db/schema/history.ts`) hold sales from before the
  till, for the Sales and Gross profit reports only. Nothing in
  `src/lib/history/` touches a batch or the ledger, and nothing about stock --
  the movement report, valuation, alerts, FEFO -- reads history. Only past days
  are accepted (today belongs to the till), an identical file is refused while
  its first copy is active, and a wrong import is *withdrawn* with a reason,
  never deleted. `sales.import_history` is the control; the Settings "import"
  switch is the catalogue's button and does not hide it.
- **A panel entry is an order the pharmacy places for a doctor, not a sale and
  not stock.** A doctor may not sell medicine, so the pharmacy orders for them
  on its own surat pesanan and resells at the negotiated price; that order never
  sits on the shelf. `panel_entries` (`src/db/schema/panel.ts`,
  `src/lib/panel/entries.ts`) writes no `stock_movements` row and moves no
  batch -- putting it through the ledger would invent units the pharmacy never
  held. It is a record of the order and the money, so every entry names its
  surat pesanan, the recipient and the account that recorded it; it is never
  paperwork cover for someone else's shipment, and narkotika and psikotropika
  are refused (`PANEL_RESTRICTED_CLASSES`). The entry date is a plain `date`, a
  wrong entry is *voided* with a reason and never deleted, numbers go through
  `lockNumberSeries`, and cost and margin are removed in the DAL for anyone
  without `reports.financial` -- the same split as the reports. Its money does
  reach the main figures, and all of them read one definition of what an entry
  is worth and when it counts, `src/lib/panel/amounts.ts`: the Panel screen, the
  Sales and Gross profit reports (`panelWithin`), the dashboard's takings and
  chart, and the morning digest, the way imported history does -- revenue,
  units, cost and margin, never stock. It is not a till basket, so it stays out
  of transactions, the average sale and the hour chart; it shows as its own line
  ("including Panel Apotek") wherever it is added to takings.
  **An entry counts only when it is approved and not voided.** With
  `settings.panelApprovalRequired` on, an order from anyone but the owner starts
  `pending` and counts for nothing until someone holding `panel.approve` decides
  it; nobody decides their own, a decision is final (a wrong one is answered
  with a new entry, as a wrong void is), and the owner's own orders are never
  held -- nobody is above them. **PPN is a snapshot, not a recomputation.** An
  order carries it only if the pharmacy charges PPN at all (`taxEnabled`) and
  the order is ticked (`settings.panelTaxDefault` is only the starting tick),
  worked out by `saleTotals` -- the till's own function -- at the rate in force
  on the entry's own day and in the pharmacy's mode, then stored; later changes
  to rate or mode rewrite nothing. On top it is collected and adds to what was
  paid; inside it comes out of net sales, exactly as on a till sale.
- **Net sales are after discounts, returns and PPN**, and every table adds up to
  the statement above it. `itemSales` in `src/lib/reports/queries.ts` spreads
  each sale's discount and inclusive PPN over its lines as exact fractions and
  hands out the whole rupiah by largest remainder (`apportion`); rounding each
  product on its own left the product table a few rupiah off the statement.
  History lines without a `unit_cost` count as sales and are left out of gross
  profit -- a cost of zero would report them as pure profit.
- **A decimal point is never a thousands mark.** `parseMoney` accepts only true
  groupings (`15.000`, `1,500,000`) and refuses `9090.91`, which it used to read
  as 909.091. The spreadsheet importers use `parseSheetMoney`, which rounds a
  one- or two-digit decimal to the rupiah, and the workbook reader turns a
  number cell into plain digits (`9999.9899999` -> `9999.99`).
- **CSV writes money as a plain integer**, never a formatted amount: `15000`,
  not `Rp 15.000`. A formatted amount is text to a spreadsheet, so a column of
  them sums to zero -- `parseFloat("15.000")` arriving from the other direction.
- **The hosted demo is the only deployment with `DEMO_MODE=1`.** It runs on
  Vercel + Supabase from the `demo` branch, which the release workflow moves
  to each new tag -- nobody commits to it. `DEMO_MODE` labels every screen and
  makes `sendMail` refuse; nothing else relaxes. It must never be set on a
  clinic install. Its nightly alerts come from `/api/cron/alerts`, which
  refuses every request when `CRON_SECRET` is unset, as it is on a clinic PC.

- **The Android till's offline sales are replayed, never trusted.** The app
  (`mobile/`) sells offline from a copy, but each sale reaches the ledger only
  through `replayOfflineSale` in `src/lib/offline/replay.ts`, which runs it
  through `commitSale` against the stock as it is now. What cannot be booked
  is never dropped -- the medicine has already left -- it waits in
  `offline_sale_reviews` until a manager books it or closes it with a note.
- **The till phone sells in the app, online first.** Signing in on a `till`
  device opens the app's own till, never the website (the device menu still
  reaches it). Online, each sale goes to `/api/device/sale`
  (`src/lib/offline/till-sale.ts`), authenticated by the device token *and*
  the cashier's own till session from `/api/device/login` -- the cashier is
  never taken from the request body -- and is booked through `commitSale`
  with its real number on the receipt. A refusal is final: nothing has left
  the shop. Only a sale the server never answered is kept offline, under the
  same `clientId`, so `sales.offline_client_id` books it once. Online sales
  carry `device_id` but no `offline_number`, and only `offline_number` sales
  count towards a pass's limits.
- **Offline receipts are the one exception to server-allocated numbers.** The
  phone prints `OFF-<device code>-<seq>`; on sync the real number is allocated
  under `lockNumberSeries` as usual, in the series of the day the sale
  happened, and `sales.offline_number` keeps the temporary one so a paper
  receipt stays findable. This was decided with the owner, not drifted into.
- **An offline sale is dated by the server's clock.** Its pass was issued at a
  time the server recorded; the phone reports milliseconds since then on
  Android's monotonic clock, which the date setting cannot move. The phone's
  wall clock is informational only.
- **The till must reach the server once a day.** Each snapshot carries a
  24-hour pass (`device_passes`); the app refuses to sell once it runs out,
  after a reboot, or with a clock turned back, and the server flags any sale
  outside its pass. Only a `till` device gets a snapshot, and a snapshot never
  holds cost prices.
- **The app and the website share one set of totals.** `saleTotals` in
  `src/lib/stock/totals.ts` is what `commitSale` charges and what the app
  bundles; `src/lib/offline/contract.ts` is the API both compile against.
  Neither may grow a second copy.
- **The release APK is shrunk, and stays shrunk.** Before Android installs a
  sideloaded app it waits 17 s for Play Protect, whose check on the phone
  scales with the code: the unshrunk 3.3 MB build never answered in time on
  a Galaxy Note10, and an install started from the browser then sat on
  "Installing..." for good. Shrunk (about 1.1 MB) it answers in 1-3 s.
  `minifyEnabled` and `proguard-rules.pro` keep what is reached by name -- the
  JavaScript interface, the Capacitor plugin, the manifest's components. The
  first install of a new release can still stick while Google scans it on its
  side; the same file passes on a second try, which is why `ApkInstaller`
  offers a retry and the install page says so (`mobile/README.md`).
- **Every release of the app is signed with the same key, or not published.**
  Android installs an update only over an app signed by the one before, and
  uninstalling to get round it deletes unsent offline sales. The key lives
  outside the repository (`npm run signing-key` in `mobile/`) and reaches the
  release workflow as secrets; without them the workflow skips the APK rather
  than signing it with a throwaway key. The app's version code is derived
  from the release version, so each release installs as an update.
- **Anyone signed in may download the app** (`/settings/app`). It grants
  nothing their account does not already have; `/settings` itself stays
  `settings.manage`. The server fetches the APK of its own version from the
  release once and serves it over the tailnet (`src/lib/app-download.ts`).
- **Signing in on the app goes through `authenticate`**
  (`src/lib/auth/sign-in.ts`), the same rate limits and locks as the website's
  form -- the app is not a second door with weaker locks.

- **Confi-D attendance is a separate kind of account, not a role.** An
  `attendee` (`users.kind`) holds no permission at all: `assertPermission`
  refuses them, `requireSession` sends them to `/settings/app`, and the till's
  `/api/device/login` refuses them (`attendance_only`). They reach the server
  only through `/api/attendance/*`, the one path the installer publishes with
  Tailscale Funnel (port 8443) -- everything else stays tailnet-only. The rule
  that the owner never learns a working password is relaxed **for attendee
  accounts only**, at mo's request: the owner may set an attendee's password
  (with an optional "must change"). Staff accounts are unchanged.
- **Attendance is a record, never rewritten.** A check-in needs a position
  inside the clinic's circle *and* the person's confirmation on screen;
  checking out anywhere is allowed and flagged. Overtime counts only once
  approved, nobody decides their own, and a decision is final. Flags are
  reviewed (a note is optional, on refusals too), never deleted. The server dates every event on its own
  clock from the phone's monotonic one (`dateMoment` in
  `src/lib/attendance/service.ts`); the phone's wall clock is a fallback that
  gets the event flagged. Location is recorded only while a stretch is open,
  and the person is told so before their first check-in.
- **One approved phone per person, one person per phone**
  (`attendance_devices_one_phone_per_person` / `..._one_person_per_phone`).
  Approving a new phone retires the old one; that is what stops a colleague
  checking in for someone else.

- **The clinic switch.** A new install has it off until the owner turns it on in
  Settings. The 2.0.0 update turned it on for pharmacies already running, in
  `0021_clinic_main`, so nobody updates into a hidden appointment book.
- **The clinic is the app's main interface.** Sign-in lands there and every
  screen is under `/clinic` (screens in `src/app/(clinic)/`, rules in
  `src/lib/clinic/`, permissions and audit in `src/lib/dal/clinic/`), on the
  pharmacy's accounts, sessions, remote access and settings row. The pharmacy's
  old addresses are redirected by `movedTo` (`src/lib/ui/moved.ts`); its old
  screens' code is still in `src/app/(app)/`, unreachable, so a change belongs
  in the clinic's screen. Downloads (exports, templates, the APK) kept their
  old addresses. The clinic's tables live in the Postgres schema
  `clinic` (`src/db/schema/clinic*.ts`), so `scripts/lock-data-api.ts` covers
  that schema too. The clinic switch in Settings means appointments and
  treatments: off hides those, not the frame; the `clinic.*` permissions control
  them. `clinic.view` alone
  shows a person their own column, tickets and hours; everyone else's needs
  `clinic.view_all`, and records, photos and form answers need
  `clinic.records`, which no front desk template carries.
- **An access level only writes a person's own permission list.** What is
  checked is still the list. Saving a level rewrites it for everybody on it;
  changing one person by hand takes them off the level. It needs
  `users.manage`, and never reaches the owner. "Add Employee" goes through
  `addLogin`: a real staff account, its password shown once.
- **A clinic ticket never moves stock itself.** Products on it, and the
  supplies a service uses up, go through `commitSale` and `applyMovement` when
  the ticket closes, in the same transaction: expired stock is refused there as
  at the till, and voiding the ticket goes back the same way. Selling a product
  there also needs `sales.create`, and voiding a ticket that sold one also
  needs `sales.void`. A purchase order (`ordering.ts`) is paper: what arrives
  is booked in through `receiveStock`, and what is low is what the pharmacy's
  alerts call low.
- **The clinic does all of the pharmacy's stock work, and has no rules of its own
  for it.** `/clinic/products` is a whole section: receiving, counts, write-offs,
  alerts and their rules, categories, suppliers, imports, till sales, returns,
  offline sales, Panel Apotek and the pharmacy's reports. Every screen is the
  clinic's own, over the same `src/lib/dal/*` functions the pharmacy's screens
  call -- a new rule goes there, never into a clinic action
  (`clinic/stock-actions.ts`), or the two areas will disagree about one shelf.
  What the person holds decides what the menu shows (`_ui/stock-menu.ts`).
- **Products sold on a clinic ticket are given back on the ticket.** `voidSale` and
  `createReturn` refuse a pharmacy sale that belongs to one
  (`sale_on_clinic_ticket`), in both areas: undoing half of a ticket would leave
  its payments, points and commission standing on goods that came back.
- **A batch chosen at the clinic's checkout is kept on the ticket line**
  (`batch_id`, `batch_reason`) and handed to `commitSale` when it closes. It must
  still be sellable, needs a reason and `sales.batch_override`, and choosing the
  one that expires first anyway stores nothing. A line somebody else was allowed
  to put there survives an edit by a person who is not.
- **A closed ticket is final about money.** It is voided with a reason, or part
  of it refunded (`refunds.ts`): a record of its own, dated the day the money
  went back, that also takes back what it was for. A ticket with a refund cannot
  be voided. `closed.ts` may correct who did it, the time, the type, the tip and
  the payment type, as correcting rows; never what was sold or for how much.
  Payments, balances, points, gift cards and package visits are append-only
  entries whose sum is the balance; nothing stores a running total.
- **A discount category (VVIP, VIP) is a named rate a patient is put in**
  (`clinic.discount_levels`, Settings > Discount Categories, `clinic.manage`;
  putting a patient in one needs `clinic.price`). The better of the category's
  rate and the patient's own is taken, never both, and a rate set for one
  service or product category on the patient stands over both. Changing or
  switching off a category reprices its patients' unpaid tickets. Categories
  are the business's, not one clinic's.
- **Every discount is worked out in `discounts.ts`, in one fixed order.** The
  line, then the client's own or their membership's (whichever is better for
  them), then promotions, then the whole ticket, then loyalty. The screen and
  the server both call it. Gift cards, credit and memberships are never
  discounted. A receipt takes only the line's own discount off the line; every
  other one has its own row below, so the numbers add up to the total.
- **Money held is not a sale.** Gift cards, credit and deposits become sales when
  they are used. Packages, prepaid visits and memberships are sales on the day
  they are sold, so a visit taken out of one adds nothing to the day it happens.
  Service revenue stands only in the clinic's
  own reports, while products stand in both, so the two are never added
  together. Clinic reports read one set of rows (`reporting/facts.ts`);
  `NET_OF_TICKET` is what a ticket came to. A refund counts on the day it was
  given. Cost and profit columns need `reports.financial`, as in the pharmacy.
- **The clinic takes no card payments and never claims to.** An online gift card
  order is a promise with a number: the card exists once a person says the
  money arrived, and is sold through the ordinary checkout. Memberships are
  renewed at the desk. Payroll works out what is owed and pays nobody; a run is
  never edited, only voided and worked out again, and only the latest one. A
  time entry is voided and replaced, never rewritten.
- **An Orchid backup is read, never restored.** `src/lib/clinic/orchid/` decodes
  the SQL Server pages in the zip itself (verified against Orchid 9.0.2 only; a
  table whose rows do not add up is refused). Settings → Import brings clients,
  services, products, staff and past *product* sales; running it again adds
  nothing. It creates no stock. A balance comes in as a correction on the client
  (never onto one somebody already corrected by hand) and prepaid visits as a
  package with no ticket, so neither is a sale anywhere. It never asks for password or card columns, and brings products in
  as `consumable` because Orchid records no drug class. A real backup is patient
  data: never commit one; `ORCHID_BACKUP=<zip> npm test` tests against it.
- **Pay is brought over from Orchid, and proven against it.** Hourly rate,
  salary, service and product percentages go to staff who have no pay setup;
  service bonuses only while no service has one. A setting Orchid uses that has
  never been seen in a backup (a table, a deduction) leaves that person out. A
  flat bonus is paid only where commission on that line is, as Orchid did.
  `tests/clinic-orchid-pay.test.ts` compares `calculatePay` with every
  commission calculation a real backup holds; Orchid keeps no wage calculation,
  so hourly pay has nothing to be compared with.
- **Orchid's past tickets and time clock are history, apart from everything.**
  `clinic.history_tickets`, `history_lines` and `history_hours` hold what
  happened before this system, as Orchid had it. They are no ticket, sale,
  payment or time entry: nothing is in the ledger, the drawer, `facts`,
  commission or payroll. Only the History reports (`reporting/history.ts`) and
  the client's record read them, and nothing rewrites a row -- except that a
  client who was missing is filled in on a later run, and a merge carries
  theirs over. Products sold are also in `history_sale_lines` for the
  pharmacy's reports, so the two are never added together. A run adds only the
  ticket and time clock numbers that are not there yet.
- **Checkout takes its locks in one order**: tickets (sorted), clients (sorted),
  gift cards, packages, memberships, supplies, batches, then the pharmacy's sale
  number. Group checkout closes several tickets in that same order; a new lock
  goes in its place in the list, never at the end because it was written last.
- **A cut of every sale is on top of commission** (`employee_pay.cut_service_bps`,
  `cut_product_bps`): a share of every service and product line on a closed ticket,
  whoever is named on it or nobody, after discounts and without tax. It is the
  person's own, not a profile's, counts as commission for "wage or commission,
  whichever is higher", and stands in a run's detail as `cutService`/`cutProduct`.
  Only a cut an earlier run paid is ever taken back. The pharmacy till earns none.
- **Several clinics are one business in one database.** Clients, services, the
  catalogue, prices, item minimums, suppliers, gift cards, packages, memberships,
  points, balances, payroll, settings, the timezone and every number series are
  shared, until the owner keeps the clinics separate (the next rule). What *happened* belongs to a clinic: tickets, the waitlist, rooms,
  closed days, the drawer, expenses, purchase orders, sales, returns, counts,
  panel entries, history, kiosks and phones each carry `branch_id`. The rules are
  in `src/lib/branches/`, the permission side in `src/lib/dal/branches.ts`. With
  one clinic every screen looks as it did before there could be two.
- **Clinics can be kept separate: each then runs on its own.** The owner's words
  for it: independent, except where the owner does not want it. It is a switch
  over how lists are read, not a second copy of the records. `settings.clinics_separate` (the owner's, on
  Settings, Locations; off by default) decides; `src/lib/branches/separate.ts`
  holds the one rule. Clients, services and their categories, packages,
  memberships, promotions, rewards, forms, gift cards, campaigns, service taxes,
  commission profiles, products, product categories, barcodes and suppliers each carry the clinic that made them
  (`branch_id`), written whichever way the switch stands. Off, nobody reads it.
  On, every list is `listedAt(table, clinic)` and every record opened by its id
  is checked with `known` / `assertKnown` in the DAL. **A new query on one of
  those tables must say one or the other, and a new insert must be given the
  clinic that is open**: a library function left to its default writes to the
  main one. `tests/clinics-separate.test.ts` makes one of everything at the
  second clinic to catch that.
  What both clinics had used by the day of the switch stays on both lists
  (`shared_records`): splitting a patient or a product in two would rewrite a
  history or the ledger. Turning it back deletes and merges nothing, so a code
  may then stand on two records; lookups take the clinic's own first
  (`ownFirst`), and a record may always be saved with the code it already has.
  Codes, names, numbers and barcodes are unique per clinic in the database, and
  across the shared list in code while there is one; a gift card's code is
  unique in the whole business. Separating is refused while a shelf is shared or
  a transfer is on its way, and while it is on neither can be started. Each
  shelf's alerts then answer for its own clinic's products.
- **While separate, each clinic also has its own numbers, settings, website and
  payroll.** `clinic.settings` is a row per clinic (`settingsOf`): the main one's
  holds for everybody while they are one, the others start as a copy of it with
  their website unpublished (`startSettings`) and keep their row for next time.
  So `loadSettings`, `loadOptions`, `saveOptions`, `mailSetup` and `taxesOf` are
  always told which clinic is asking: the ticket's, else the client's, else the
  open one. Logos, gallery and card designs go with the settings (`picturesOf`).
  A public page is for the clinic its address names (`?clinic=`, written with
  `clinicPath`, read by `publicClinic(wanted)`), and a link in a message is for
  the clinic that sent it (`clinicOfLink`). A payroll run carries its clinic, or
  none when it paid everybody: hours and fixed pay follow the person's usual
  clinic, commission and tips the ticket's, and a run for everybody can be read
  but not changed from one of them. A visit moved to another clinic takes a new
  number there, and its history says the old one. What stays the business's:
  accounts and access levels, PPN, the mailbox, the timezone, the pharmacy's
  alert rules and module switches, the receipt's footer and language.
- **A file or an Orchid backup goes into the clinic that is open**, and is
  compared only with what is on that clinic's lists, so two clinics' backups may
  use the same numbers, codes and staff names without touching each other. The
  same file of past sales may be brought in once at each separate clinic.
- **The open clinic lives on the session** (`sessions.branch_id`), never in the
  address or the browser. A switch is also kept on the account
  (`users.last_branch_id`), and the next sign-in opens there. Two rules hold in all DAL code: a *list* is of the
  clinic that is open; *one record by its id* may be read or acted on in any
  clinic the person may work at (`mine`, `isMine`, `assertMine`, `onMyShelves`),
  and is "not found" elsewhere. A tab opened before a switch is blocked by
  `ClinicGuard` until its reader chooses, because saving from it would land in
  the other clinic.
- **Who may open which clinic is `clinic.branch_users`**, not a permission: what a
  person may *do* is the same everywhere. No rows means the main clinic only; the
  owner opens all. Changing it needs `users.manage`, nobody hands out a clinic
  they cannot open, and nobody changes their own list.
- **A shelf belongs to a clinic.** `batches.branch_id` is always a clinic that
  keeps its own stock; one that shares another's (`stock_branch_id`) is resolved
  by `shelfOf` before anything reads or writes a batch. A borrowed shelf cannot
  be lent on, and the main clinic always has its own. Alerts are per shelf: the
  main one answers for the whole catalogue, any other only for what it has ever
  held, or a new clinic would open with an empty-shelf alert for every product.
- **A phone's offline sales stay with the clinic they were made at.** The clinic is
  written on the pass (`device_passes.branch_id`) when the copy is handed out, so
  moving the phone (`moveDevice`) before it has synced cannot take the sale off the
  other clinic's shelf; a sale waiting for review keeps its clinic the same way.
- **Stock crosses between clinics only as a transfer** (`src/lib/stock/transfer.ts`),
  through `applyMovement` at both ends. It leaves the first shelf when it is sent
  and joins the second, as a child batch with the same lot and expiry, when
  somebody there receives it whole; until then it is on neither, and can be
  called back with a reason. Expired and quarantined stock is refused by the
  ledger, narkotika and psikotropika by `TRANSFER_RESTRICTED_CLASSES`. Whether
  medicine may move between two licensed addresses at all is the APJ's to say.
- **The main clinic has a fixed id** (`MAIN_BRANCH_ID`) and can never be put away.
  Everything from before there were several is its. Its name, address and phone
  fall back to the settings row's; another clinic's address never does.
- **A person works at one clinic a day.** `clinic_shifts` names the clinic of each
  weekday and each odd day; the other clinics' books say where they are, and two
  bookings for one person clash whichever clinics they are in. Payroll is the
  business's unless the clinics are kept separate; a clinic's profit report counts
  its own runs, and of a run for everybody the wages of those whose usual clinic
  it is, and says so.
- **Attendance's clinics are a separate list** (`attendance_clinics`): a perimeter
  and a week for the Confi-D app, not a book, a shelf or a till. Each may name
  the location it is (`branch_id`).
- **An attendance account may be somebody on the staff list**
  (`attendance_profiles.employee_id`), and from the start is one: creating an
  account makes the staff record (or takes the one chosen), and migration 0022
  did the same for older accounts. It stays an attendee with no permission;
  for a linked person the shift is the clinic schedule, not the attendance week. An
  account left unconnected (unlinked by hand, a name a staff member already has,
  an overnight week) is connected from the locations list, its settings or the
  staff member's page. A matching name is only suggested (`suggestStaff`): a
  link to *another* record decides pay, so it is never made without somebody
  pressing the button.
- **An hour is paid once** (`src/lib/clinic/hours.ts`), a day at a time: hours a
  manager wrote into the time clock, else attendance (regular plus approved
  overtime, even when that is nothing), else the person's own clock. Payroll,
  the time clock screen and the hours report all read `workedDays`. A finished
  run never changes.
- **Two bookings cannot hold the same person or room by accident.** Every
  write to the book goes through `src/lib/clinic/book.ts`, which locks the day
  (`lockDay`) before checking: the clash is with rows that may not exist yet, so
  no row lock can see it. A setting decides whether a clash
  is refused or warned about; a warning is passed only when the person at the
  desk says so. Breaks, closed days, room hours and service limits are the same
  kind of check. A treatment over several days holds its later days as time
  blocks tied to the ticket (`blockStands`) and is never bookable online.
- **`/book` is the one part open to people with no account**: booking, gift
  cards, reviews, the website, client accounts, the kiosk and the links in
  messages. It answers only while the clinic and that part are both switched on.
  `src/lib/dal/clinic/online.ts` and `public.ts` check the shape of everything
  sent and give back services, staff names and free times, never a client or
  whether one exists. A booking made there is the one write without a user id:
  nobody was signed in, so the ticket says `online` and the audit log says
  "booking page". It is reachable only where the app is; publishing it to the
  internet is the owner's decision and the installer does not do it.
- **A client's link opens one thing, and is stored nowhere.** Only its hash is
  kept, and a waiting message holds a placeholder until it is sent
  (`links.ts`). Which client a public page is for comes from the link or the
  sign-in, never from what the page sent. The kiosk holds a key, not an account,
  and answers a phone number with today's visits and a first name.
- **Email sends itself, WhatsApp waits for a person.** Every message is a row
  first (`messages.ts`, sent by `outbox.ts` on the clock `src/instrumentation.ts`
  starts). Opening the chat is recorded as the sending, because the app cannot
  see more. Campaigns reach only clients who opted in, whoever picked them. A
  template that still says "write your news here", or a consent form still
  holding its sample statement, cannot be sent or put to use. A review is on the
  website only with the client's consent.
- **Treatment records and signed forms are never rewritten.** A correction is a
  new entry. The audit log holds ids, never what a record says (`activity.ts`
  shows only fields named there), and photos are served only through
  `/clinic/photos/[id]`, which checks `clinic.records`. Pictures uploaded for
  the website and staff are public by design and live apart from them.
- **Google Calendar is a copy of the book, written one way.** Nothing is read
  back. `src/lib/clinic/calendar-sync.ts` works out what every calendar should
  hold and sends the difference, so nothing that changes a booking has to tell
  it; it runs every minute. It signs in as a service account the owner made and
  shares calendars with (`google.ts`), outgoing requests only. Google is sent a
  first name, time, staff and clinic -- service names only if the owner turns
  that on, and never notes, records or a phone number. The key is a secret like
  the SMTP password: never sent to the browser or the audit log.

## Conventions

**Authorization lives in the DAL** (`src/lib/dal/`), next to the data. Hiding a
nav link is a courtesy; it is not a control. Every server action calls
`assertPermission` even when its screen is already gated. `src/proxy.ts` does
optimistic cookie checks only — never a database call, never a permission check.

**No string literals in components.** Every user-visible string goes through
`next-intl` with parity between `src/i18n/messages/id.json` and `en.json`; a
test enforces that they cover the same keys. Enums store stable keys and render
through the catalogue — never store display text.

**Three locales are separate concerns:** the UI locale is per user; the receipt
locale is a business setting (customer-facing, not the cashier's preference);
data — item names, lot numbers, typed reasons — is never translated.

**Expiry is a calendar date**, stored as `YYYY-MM-DD`, rendered as `15 Mar 2027`
in both languages. Never a numeric date: `03/04/2027` is two different days
depending on the reader, and a misread expiry is a safety problem.

**Enum values live in `src/lib/catalogue/enums.ts`**, not in the schema. The
schema builds its `pgEnum`s from that module, so forms can render options
without pulling drizzle's pg-core into the browser bundle.

**Every report downloads as CSV and as Excel from one description**:
`src/app/(app)/reports/[report]/export/model.ts` lists each report's tables as
plain values (rupiah as integers, percentages as basis points) and `route.ts`
writes the first table as CSV or all of them as a workbook -- a summary sheet,
then a sheet per table, each with the letterhead, number cells and a totals
row. The description's types and the workbook layout live in
`src/lib/reports/export-file.ts`, shared with the Panel's own download
(`src/lib/panel/export.ts`, `src/app/(app)/panel/export/route.ts`): a second
copy of the layout is a second place for the letterhead to drift. A report is
also printable on A4 (the report page sets its own `@page`; the global print
rule is the 80mm receipt, so any screen meant for paper -- the Panel's too --
sets its own and brings the letterhead), and a report table prints every row
even when the screen shows the first 25. The Panel's list is capped at 200 on
screen and on paper, and says so; a download is never capped.

**Reports aggregate in SQL**, in `src/lib/reports/queries.ts`, which takes an
executor and no session -- the same split as `src/lib/stock/*`, and what makes
the arithmetic testable against a real database. Note that Postgres will not
match a `GROUP BY` expression containing a bind parameter against the same
expression in the `SELECT`; group by output position (`groupBy(sql`1`)`) when
the timezone is interpolated.

**The camera is a scanner, not a second entry path.** `ScanButton` in
`src/components/BarcodeScanner.tsx` hands its payload to the same `findForSale`
the keyboard feeds, so a GS1 code read off a box resolves exactly as a USB
scanner's would. It uses the browser's own `BarcodeDetector` -- no bundled
decoder, because one that misreads drug packaging is worse than no camera. Where
it cannot scan it says which of the three things is missing -- https, the camera
API, the decoder -- rather than hiding the button. A button that is simply absent
is indistinguishable from a feature that was never built, and nobody can act on
that; "the camera needs https" is something the owner can fix.

**The import template is a workbook, and only its first sheet is read.**
`/items/import/template` serves an .xlsx: a Data sheet to fill in, and a Guide
sheet (`src/lib/catalogue/import-guide.ts`) saying what every column wants,
translated into the downloader's language. The column names on the Data sheet
are fixed English identifiers and stay untranslated -- they are what
`parseImportCsv` matches. An uploaded .xlsx is turned into CSV by
`importFileToCsv` and goes through the one validator; there is no second set of
rules. `src/lib/format/xlsx.ts` is a small reader and writer on `fflate` rather
than a spreadsheet library, which would add tens of megabytes to a machine a
shopkeeper installs. The template writes every cell as text so a date stays
`2027-12-31` and a barcode keeps its leading zeros.

**The Tutorial button opens written guides, filtered like the menu.**
`src/lib/tutorials/guides.ts` lists each guide and section with the
permissions (any of) and module it needs; `/tutorials` shows only what the
account can use, and each guide's "show me" button runs the guided tour over
just its own screens. The words are in `guides.items.*` in both catalogues, with
steps as numbered keys (`"1"`, `"2"`...) because the catalogues are trees of
strings. When a screen's behaviour changes, change its guide too -- a guide
that describes the old till is worse than none.

**A page is small, because the server is a Chromebook.** The translations reach
the browser as a script it fetches once (`src/i18n/browser/Words.tsx`), never as
a prop: `NextIntlClientProvider` in a layout wrote 365 KB into every page and
every save (`tests/page-weight.test.ts`). `change()` already brings the fresh
page back with the answer, so no `router.refresh()` after it. Links in menus and
lists are `prefetch={false}`: no screen has a `loading.tsx`, so a prefetch draws
nothing early and still costs the server a request per row. The settings row is
read through `settingsRow` and the clinic's through `loadSettings`, both once per
render. A job that touches many rows does it in one statement, as `runAlertJob`
does.

**Every literal message key exists.** `tests/message-keys.test.ts` scans `src`
for `t("a.b.c")` and fails on any key that is not text in both catalogues; a
missing key renders as its own name on screen. It cannot see keys built at run
time, so a key that is both a label and a group of labels (`reports.export` once
was) still needs care.

**Add a dependency by editing `package-lock.json`, not by `npm install` on a
Mac.** npm on macOS prunes the optional platform packages from the lock (esbuild
and friends for Windows and Linux), which is exactly what broke `npm ci` on
Windows once. Check `git diff --stat package-lock.json` after any install: a
new package is a handful of added lines, never hundreds of removed ones.

**Money and dates go through `src/lib/format/`.** Never `parseFloat` a price:
`parseFloat("15.000")` is 15, and in Indonesian that string means fifteen
thousand.

**Server-only modules** import `server-only`. `src/lib/auth/password.ts` cannot
— the seed and migrate scripts need it — so anything the UI needs from it lives
in `password-policy.ts` instead. Importing the crypto module from a client
component fails the build on a missing wasm target rather than on anything that
names the real problem.

**Business logic stays out of the DAL.** `src/lib/stock/*` holds the rules and
takes an executor and an actor id; `src/lib/dal/*` adds permissions and audit
around it. That split is what makes the ledger and the till testable at all --
anything welded to a session cannot be tested.

**A screen people use on a phone is built for the phone first.** The pharmacy's
staff open the app on theirs, and the main content column is a phone's width on
a laptop too: the menu takes about 290px, and `<main>` is capped at `max-w-6xl`,
so a 1280px screen beside the Panel's order form leaves the list about 570px.
So: a list that has more columns than that is **cards below the width its table
needs, chosen with a container query on the list's own box (`@container` and
`@4xl:`), never `md:`/`lg:`, which measure the screen** -- and the table is
still what paper gets (`print:block`). Inputs are 16px (`inputBase` already is;
a smaller one makes iOS zoom the page on focus), buttons and rows a thumb hits
are at least 44px tall, a long form's Save is sticky to the bottom of the
screen, and an outcome shown at the top of a long form is scrolled into view
after Save. Optional fields fold away. `src/app/(app)/panel/` is the worked
example (`PanelList`, `PanelForm`, `PanelEntry`).

**The dashboard is a catalogue of widgets, and a layout is never a grant.**
`src/lib/dashboard/widgets.ts` lists each widget with the permission it needs
and how many of four columns it takes; `layoutSpans` packs them and widens the
last of a row, so a cashier's dashboard does not look like the owner's with
holes in it. The page (`src/app/(clinic)/clinic/dashboard/page.tsx`) fetches
only what the visible widgets need. The permission follows the reports split:
what the till already shows a cashier needs `sales.create`, who sold what and
how it was paid needs `reports.sales`, and the one widget with cost prices in
it (`money_overview`) needs `reports.financial`. The stock widgets carry batch
and item counts, never a value, which is why they sit behind `alerts.view`.
An account the owner has arranged keeps the list it was given: a widget added
in a later version reaches it only when the owner adds it. "Today against
yesterday" compares the till by the same time of day (`tillTakingsOn` with
`until`) -- against a whole day, every morning looks like a collapse. The
expiry calendar's bands are the alert rules' own windows and colours, and its
neutral band is `--mark-quiet`, validated against the notice blue in both themes.

**The clinic wears the original's clothes, not the pharmacy's.** Its screens
follow the Orchid / DaySmart Spa screenshots, and a screen without one is built
from the same parts, so nothing in `(clinic)` invents a layout. It is light
only, set in DM Sans, with a white top bar of icons over labels
(`_ui/TopBar.tsx`, `_ui/nav.ts`). The parts are in `_ui/`: a list is a
`TitleBar` with tabs, a `Strip` (blue button first, then grey search and
filters) and `Records`; one thing is a `RecordBar` with a close cross over
centred `Panel`s and a `SaveBar`; checkout and the form builder number their
steps in the bar. `Records` sorts and finds by the words on screen; a list that arrives a page
at a time passes `sortable={false}` and sorts in its query, and a screen with
its own `SearchBox` passes `find={false}`. A row that needs one or two fields opens a small `Dialog`
where it was pressed; the large appointment window keeps its button in the dark
bar at the top. Settings and Products each have a side menu (`_ui/SideMenu.tsx`): Settings one
subject per page, Products its lists, in the route group `clinic/(stock)`. A list
page there opens with `Head`; one product, sale, count or new entry is a
`RecordBar` page outside the group, without the menu. A choice
from a long list is a `Combo`. `Refusal` scrolls itself into view, clear of the bars that stay on screen, because
the button that was pressed can be far from it. Class names shared with server
components live in `_ui/styles.ts`: a constant exported from a `"use client"`
file reaches a server component as a reference, not as text. The public pages
take their colours from the owner's (`src/app/book/_ui/look.ts`, `--brand*`),
which works out readable ink for whatever was chosen. English labels keep the
original's Title Case; Indonesian says pasien, voucher and staf throughout.

**The pharmacy's settings are changed from the clinic one page at a time**
(`/clinic/settings/{company,pharmacy,ppn,mail,phones,sample}`), through
`changeSettings` in `src/lib/dal/settings.ts`: it checks the few fields it was
given and writes the rest back as they stand through `updateSettings`, still the
only function that writes that row, so a page can never blank what it does not
show. A blank mail password means "keep it" here too. The Sign-In tab on an
employee changes who the account is (`updateAccount`), never what it may do.
Attendance stays an area of its own and is linked, not rebuilt.

**A clinic screen is remembered as it was left.** Keep a filter, view or
picker in the address (`useFilter`, or `history.replaceState`) and the top bar,
side menu and tabs lead back to it (`src/lib/ui/remember.ts`), per account and
clinic in that browser. A new parameter that asks for something once goes in
`ONCE`; one that is only where somebody had got to goes in `PASSING`.

**The Clock In button can be switched off** (`options.timeClock.button`, Settings
-> Time Clock), for a clinic that wants check-ins from the attendance app only.
`punchClock` refuses a new stretch while it is off; clocking out, Add Hours and
the payroll are unchanged.

**Clinic options are one JSON column with a default for every field**
(`src/lib/clinic/options.ts`): a section that does not parse falls back alone.
There is a row of them per clinic, read through `settingsOf`.
Report choices change nothing until Run Report is pressed.

**A paper names its clinic through `paperOf(branchId)`**, a report through
`reportPlace(clinic)` (both in `src/lib/dal/branches.ts`), never through the settings
row: that one only knows the business. Report functions take `clinic?: string | null`
-- none is the open one, `"all"` every clinic the person may open -- and decide in the
DAL what that may mean. Words are "location" / "lokasi" on screen, "clinic" and
"branch" in code.

**Attendance is organised by location.** It lives at `/clinic/attendance`:
today, to review, hours, and locations with their people; a person is added
under one (`?clinic=`). `people/[id]` is a record (the last two weeks, the
month, a day in detail), never a form; `people/[id]/settings` holds the form and
the link to the staff list. Day bars are
`_ui/ShiftTimeline`, and rows on one list share one `sharedRange` so they line
up. In a drizzle `sql` subquery over a single-table select, write the outer
table's columns out by hand (`users.id`): interpolated columns lose their table
name there, and the subquery silently compares a column with itself.

## Visual language

Purple accent on a lightly purple-biased neutral, with a **dark sidebar that
stays dark in both themes** -- the content area carries the theme, the
navigation is a constant anchor.

Two colour rules do not bend to the accent:

- **Drug class marks keep the official Indonesian colours** -- green circle for
  Obat Bebas, blue for Obat Bebas Terbatas, red with a K for Obat Keras. Staff
  read those off packaging all day; they are not ours to restyle.
- **Status colours were chosen with the data-viz validator, not by eye.** Amber
  and red are adjacent hues and the first pass failed the normal-vision
  separation floor. Re-run `scripts/validate_palette.js` from the dataviz skill
  before changing any of them.

## The Android app

`mobile/` is its own package (Vite + React + Capacitor), excluded from the root
tsconfig, eslint and vitest. It imports the server's pure modules through `@/`
-- `totals`, `fefo`, `gs1`, `money`, `date`, `contract` -- so anything those
modules import must stay free of `server-only`, drizzle and Node built-ins, or
the app's bundle breaks. `cd mobile && npm test` covers the offline rules;
`npm run apk` builds the APK.

**The app runs on Android 7 with a WebView as old as Chrome 61.** Pharmacy
phones are old and many never update their WebView. The build targets
`chrome61` (JS and CSS, `mobile/vite.config.ts`); `mobile/src/polyfills.ts`
fills in the few library calls newer than that, and `mobile/index.html` shows
an "update your WebView" notice instead of a blank screen on anything older.
In the app's code and in the shared server modules it bundles: no
`crypto.randomUUID` (use `randomId` in `mobile/src/lib/id.ts`), no
`AbortController` without a fallback, no `color-mix()` or `rgb(r g b / a)`
inside custom properties, and every new flex `gap` gets its margin under
`.no-flex-gap` in `mobile/src/styles.css`. `es2020` once meant Chrome 80 and
the app never got past the launch screen on older phones. Android 7.0 also
lacks Let's Encrypt's roots, which the `ts.net` address needs; they ship in
`res/raw/` and `network_security_config.xml`.

`mobile/README.md` documents the native bridge
and the files the website's `AppBridge` reads and writes -- a change to either
side's file formats is a change to both.

## Testing

`npm test`. Integration tests build a private in-memory Postgres and apply the
real migrations, so the check constraints and partial indexes are exercised
rather than mocked around. When adding a guard to the schema, add a test that
drives the database directly and asserts the constraint name — "something threw"
would also pass if the query failed for an unrelated reason.

PGlite serves one connection, and the pool cap is per process while its limit is
global -- so **stop the dev server before running data scripts**. The
development pool is capped at one connection, because overlapping queries
otherwise reset the connection and wedge the instance. Do **not** avoid
`Promise.all` in application code to work around this -- the cap handles it, and
against production Postgres concurrent reads are correct and faster.

**Concurrency is tested against a real Postgres server**, because PGlite serves
one connection and never contends:

```
brew services start postgresql@18        # once
createdb pharmacy_concurrency            # once
CONCURRENCY_DATABASE_URL=postgres://127.0.0.1:5432/pharmacy_concurrency npm test
```

Without that variable `tests/concurrency.test.ts` skips. Run it before any
release that touches `sale.ts`, `ledger.ts`, or anything that allocates a
document number.

**The clinic's doors are swept, not sampled.** `tests/clinic-dal.test.ts` calls
every function `src/lib/dal/clinic/` exports to staff with an account that holds
nothing, and with an attendee's, and expects a `PermissionError` from each. A new
one is covered the day it is written; if it is meant for the public, it belongs
in a file the test names as public.

**Contend deliberately; never hope for a race.** These tests take the batch lock
themselves and start the contenders behind it, so the contended path is
guaranteed. The first version fired concurrent sales and asserted the outcome --
and passed with every row lock deleted, because each transaction finished in
about a millisecond and they never overlapped. When changing them, delete a lock
and confirm the test fails; a concurrency test that cannot fail is a claim of
safety with nothing behind it.

## Regulatory

Not settled by us; the pharmacy's APJ and accountant decide. Current PPN
position and PKP status, record retention periods, and the SIPNAP reporting
format are all open — see the end of the plan. The code treats each as
configuration rather than hardcoding a value.
