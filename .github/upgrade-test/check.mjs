// Run from the installed app folder: `before` fills in and records what the old
// version holds, `after` checks that the new one kept it and that its screens open.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const pg = require("pg");
const url = process.env.DATABASE_URL ?? /^DATABASE_URL=(.*)$/m.exec(await readFile(".env.local", "utf8"))[1].trim();
const SITE = `http://127.0.0.1:${process.env.PORT ?? 3000}`;
const db = new pg.Client({ connectionString: url });
await db.connect();
const rows = async (text, values) => (await db.query(text, values)).rows;
const one = async (text) => Object.values((await rows(text))[0])[0];

const FILE = "/tmp/before.json";
const SUMS = {
  stock: "select coalesce(sum(qty_remaining),0)::text from batches",
  ledger: "select coalesce(sum(qty_delta),0)::text from stock_movements",
  sales: "select coalesce(sum(total),0)::text from sales",
  business: "select coalesce(business_name,'') from settings",
};

async function fingerprint() {
  const tables = await rows(
    "select table_schema s, table_name t from information_schema.tables where table_schema in ('public','clinic') and table_type='BASE TABLE'",
  );
  const counts = {};
  for (const { s, t } of tables) counts[`${s}.${t}`] = Number(await one(`select count(*) from "${s}"."${t}"`));
  const sums = {};
  for (const [key, sql] of Object.entries(SUMS)) sums[key] = await one(sql);
  return { counts, sums };
}

const problems = [];
const expect = (ok, what) => { if (!ok) problems.push(what); };

if (process.argv[2] === "before") {
  await db.query("update settings set business_name = 'Apotek Uji Pembaruan'");

  // Staff attendance as a live pharmacy holds it: the update puts these people on
  // the clinic's staff list, with their week.
  const [{ id: ownerId }] = await rows("select id from users where is_owner");
  const [{ id: staffId }] = await rows(
    "insert into users (username, full_name, password_hash, kind, status) values ('absen.uji', 'Absen Uji', 'x', 'attendee', 'active') returning id",
  );
  const [{ id: placeId }] = await rows(
    "insert into attendance_clinics (name, latitude, longitude, timezone, created_by) values ('Tempat Uji', -7.25, 112.75, 'Asia/Jakarta', $1) returning id", [ownerId],
  );
  await db.query("insert into attendance_profiles (user_id, clinic_id, created_by) values ($1, $2, $3)", [staffId, placeId, ownerId]);
  for (let weekday = 1; weekday <= 7; weekday++)
    await db.query(
      "insert into attendance_schedules (clinic_id, weekday, is_off, start_minute, end_minute, updated_by) values ($1, $2, $3, $4, $5, $6)",
      [placeId, weekday, weekday === 7, weekday === 7 ? null : 480, weekday === 7 ? null : 960, ownerId],
    );
  const [{ id: phoneId }] = await rows(
    "insert into attendance_devices (install_id, user_id, name, code, token_hash, status, decided_at, decided_by) values ($1, $2, 'Ponsel Uji', 'UJI1', 'uji', 'approved', now(), $3) returning id",
    [randomUUID(), staffId, ownerId],
  );
  await db.query(
    `insert into attendance_sessions (user_id, clinic_id, device_id, work_date, grace_minutes, check_in_client_id, check_in_at, check_in_lat, check_in_lng,
       check_in_accuracy_m, check_in_distance_m, check_out_at, check_out_lat, check_out_lng, check_out_accuracy_m, check_out_distance_m, check_out_inside, last_contact_at, last_inside_at)
     values ($1, $2, $3, current_date - 1, 10, $4, now() - interval '30 hours', -7.25, 112.75, 10, 5, now() - interval '22 hours', -7.25, 112.75, 10, 5, true, now(), now())`,
    [staffId, placeId, phoneId, randomUUID()],
  );
  const before = await fingerprint();
  expect(before.counts["public.sales"] > 0 && before.counts["public.items"] > 0, "the old install holds no sample data");
  before.version = require("./package.json").version;
  before.clinicEnabled = await one("select to_jsonb(s)->'clinic_enabled' from settings s");
  await writeFile(FILE, JSON.stringify(before));
  console.log(before);
} else {
  const before = JSON.parse(await readFile(FILE, "utf8"));
  const after = await fingerprint();
  for (const [table, n] of Object.entries(before.counts))
    expect((after.counts[table] ?? -1) >= n, `${table}: ${n} rows before, ${after.counts[table]} after`);
  for (const key of Object.keys(SUMS))
    expect(after.sums[key] === before.sums[key], `${key}: ${before.sums[key]} before, ${after.sums[key]} after`);

  expect((await one("select count(*) from clinic.branches")) === "1", "there is not exactly one location");
  // Coming from 1.x, the update switches the clinic on and moves attendance
  // people onto its staff list. That happens once: later updates leave both be.
  const first = Number(before.version.split(".")[0]) < 2;
  expect((await one("select clinic_enabled from settings")) === (first ? true : before.clinicEnabled), "the clinic switch is not as it should be");
  expect((await one("select clinics_separate from settings")) === false, "Keep Separate is on");
  for (const { s, t } of await rows(
    "select table_schema s, table_name t from information_schema.columns where column_name='branch_id' and table_schema in ('public','clinic') and table_name <> 'attendance_clinics'",
  )) {
    const strays = await one(`select count(*) from "${s}"."${t}" where branch_id is not null and branch_id <> '00000000-0000-4000-8000-000000000001'`);
    expect(strays === "0", `${s}.${t} has rows outside the one location`);
  }

  if (first) expect(
    (await one("select count(*) from attendance_profiles p join clinic.employees e on e.user_id = p.employee_id join clinic.shifts s on s.user_id = e.user_id where e.display_name = 'Absen Uji'")) === "6",
    "the attendance account did not become staff with its six working days",
  );

  // Sign in the way the server would, as the owner and as a till-only cashier.
  const signIn = async (userId) => {
    const token = randomBytes(32).toString("base64url");
    await db.query("insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + interval '1 hour')", [
      createHash("sha256").update(token).digest("hex"), userId,
    ]);
    return `pharmacy_session=${token}`;
  };
  await db.query("update users set must_change_password = false, tutorial_seen_at = now()");
  const owner = await one("select id from users where is_owner");
  const cashier = (await rows("select id from users where username = 'kasir.uji'"))[0].id;

  const open = async (who, cookie, path) => {
    const res = await fetch(`${SITE}${path}`, { headers: { cookie } });
    const body = await res.text();
    const ok = res.status === 200 && !new URL(res.url).pathname.startsWith("/login") && !/Application error|__next_error__/.test(body);
    expect(ok, `${who} ${path}: ${res.status} at ${new URL(res.url).pathname}`);
    console.log(ok ? "ok  " : "FAIL", who, path, res.status);
    return res.headers.get("content-type")?.includes("text/html") ? body : "";
  };

  const pages = ["/", "/clinic", "/clinic/dashboard", "/clinic/checkout", "/clinic/till", "/clinic/requests", "/clinic/online",
    "/clinic/clients", "/clinic/services", "/clinic/employees", "/clinic/employees/schedule", "/clinic/campaigns",
    "/clinic/products", "/clinic/orders", "/clinic/reports", "/clinic/attendance", "/clinic/time", "/clinic/payroll",
    "/clinic/gift-cards", "/clinic/memberships", "/clinic/tips", "/clinic/packages", "/clinic/rooms", "/clinic/activity",
    "/clinic/consults", "/clinic/expenses", "/clinic/drawer", "/clinic/forms", "/clinic/reviews", "/clinic/promotions",
    "/clinic/settings", "/clinic/settings/locations", "/clinic/settings/import", "/clinic/app"];
  const ownerCookie = await signIn(owner);
  // Then everything those screens link to, once per kind of address: each
  // report, and one of each thing that has a page of its own.
  const shape = (path) => path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id");
  const seen = new Set(pages);
  const queue = [...pages];
  for (let at = 0; at < queue.length && at < 500; at++) {
    const html = await open("owner", ownerCookie, queue[at]);
    for (const [, href] of html.matchAll(/href="(\/clinic[^"#]*)"/g)) {
      const path = href.replaceAll("&amp;", "&");
      // Downloads and another clinic's switch are not screens.
      const kind = shape(path.split("?")[0]) + (path.includes("?tab=") ? path.slice(path.indexOf("?")) : "");
      if (/export|template|download/.test(path) || seen.has(kind) || seen.has(path)) continue;
      seen.add(kind);
      queue.push(path);
    }
  }
  console.log(`Opened ${queue.length} screens.`);
  const cashierCookie = await signIn(cashier);
  for (const path of ["/", "/clinic/till"]) await open("cashier", cashierCookie, path);
}

await db.end();
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("All checks passed.");
