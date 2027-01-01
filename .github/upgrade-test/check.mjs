// Run from the installed app folder: `before` fills in and records what the old
// version holds, `after` checks that the new one kept it and that its screens open.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const pg = require("pg");
const url = /^DATABASE_URL=(.*)$/m.exec(await readFile(".env.local", "utf8"))[1].trim();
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
  const before = await fingerprint();
  expect(before.counts["public.sales"] > 0 && before.counts["public.items"] > 0, "the old install holds no sample data");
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
  expect((await one("select clinic_enabled from settings")) === true, "the clinic is not switched on");
  expect((await one("select clinics_separate from settings")) === false, "Keep Separate is on");
  for (const { s, t } of await rows(
    "select table_schema s, table_name t from information_schema.columns where column_name='branch_id' and table_schema in ('public','clinic') and table_name <> 'attendance_clinics'",
  )) {
    const strays = await one(`select count(*) from "${s}"."${t}" where branch_id is not null and branch_id <> '00000000-0000-4000-8000-000000000001'`);
    expect(strays === "0", `${s}.${t} has rows outside the one location`);
  }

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
    const res = await fetch(`http://127.0.0.1:3000${path}`, { headers: { cookie } });
    const body = await res.text();
    const ok = res.status === 200 && !new URL(res.url).pathname.startsWith("/login") && !/Application error|__next_error__/.test(body);
    expect(ok, `${who} ${path}: ${res.status} at ${new URL(res.url).pathname}`);
    console.log(ok ? "ok  " : "FAIL", who, path, res.status);
  };

  const pages = ["/", "/clinic", "/clinic/dashboard", "/clinic/checkout", "/clinic/till", "/clinic/requests", "/clinic/online",
    "/clinic/clients", "/clinic/services", "/clinic/employees", "/clinic/employees/schedule", "/clinic/campaigns",
    "/clinic/products", "/clinic/orders", "/clinic/reports", "/clinic/attendance", "/clinic/time", "/clinic/payroll",
    "/clinic/gift-cards", "/clinic/memberships", "/clinic/tips", "/clinic/packages", "/clinic/rooms", "/clinic/activity",
    "/clinic/consults", "/clinic/expenses", "/clinic/drawer", "/clinic/forms", "/clinic/reviews", "/clinic/promotions",
    "/clinic/settings", "/clinic/settings/locations", "/clinic/settings/import", "/clinic/app"];
  const ownerCookie = await signIn(owner);
  for (const path of pages) await open("owner", ownerCookie, path);
  const cashierCookie = await signIn(cashier);
  for (const path of ["/", "/clinic/till"]) await open("cashier", cashierCookie, path);
}

await db.end();
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("All checks passed.");
