import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { campaigns, clientLinks, clients, clinicEmployees, clinicImages, loyaltyEntries, messages, settings, ticketLog, tickets } from "@/db/schema";
import { instantAt } from "@/lib/attendance/schedule";
import { loadSettings, saveAppointment } from "@/lib/clinic/book";
import { cancelCampaign, launchCampaign, recipients, runCampaigns, saveCampaign, type CampaignInput } from "@/lib/clinic/campaigns";
import { createLink, readLink } from "@/lib/clinic/links";
import { nextDue, queueRequest, queueReminders, queueReviews, queueVisit, visitShape, wayTo } from "@/lib/clinic/messages";
import { saveOptions } from "@/lib/clinic/options";
import { openWhatsApp, runClinicMessages, sendDue } from "@/lib/clinic/outbox";
import { fill, toHtml, toPlain } from "@/lib/clinic/words";
import type { Mail } from "@/lib/digest/send";
import { addDays, pharmacyTimezone, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";

const posted: Mail[] = [];
let broken = false;
vi.mock("@/lib/digest/send", async (original) => ({
  ...(await original<typeof import("@/lib/digest/send")>()),
  sendMail: async (_config: unknown, mail: Mail) => {
    if (broken) throw new Error("mailbox is full");
    posted.push(mail);
    return { delivered: true };
  },
}));

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
let serviceId: string;
const ex = () => db as unknown as Executor;
const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));
let phone = 0;
async function person(name: string, over: Partial<typeof clients.$inferInsert> = {}) {
  phone += 1;
  const row = await c.client(name, `08120000${1000 + phone}`);
  await db.update(clients).set({ email: `${name.toLowerCase()}${phone}@example.com`, promoOptIn: true, ...over }).where(eq(clients.id, row.id));
  return row.id;
}
let next = 30;
async function visit(clientId: string, day = addDays(today(), next++), minute = 600) {
  const [row] = await inTx((tx) => saveAppointment(tx, { branchId: MAIN_BRANCH_ID, clientId, day, lines: [{ serviceId, employeeId: c.dewi, startMinute: minute, durationMinutes: 60 }] }, { id: c.ownerId, mayPrice: true }));
  return row.id;
}
/** A paid visit, `days` ago. The money is not what these tests are about. */
async function past(clientId: string, days: number) {
  const id = await visit(clientId);
  const at = new Date(Date.now() - days * 86_400_000);
  await db.update(tickets).set({ status: "closed", startsAt: at, closedAt: at, closedBy: c.ownerId, total: 300_000 }).where(eq(tickets.id, id));
  return id;
}
const of = (kind: string, clientId?: string) => db.select().from(messages).where(and(eq(messages.kind, kind), clientId ? eq(messages.clientId, clientId) : undefined));
const on = (change: Record<string, unknown>) => saveOptions(ex(), "messages", { from: 0, to: 1440, ...change } as never, c.ownerId, MAIN_BRANCH_ID);
const code = (run: Promise<unknown>) => run.then(() => "no refusal", (e: { code?: string }) => e.code);

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(ex());
  await loadSettings(ex(), MAIN_BRANCH_ID);
  await db.insert(settings).values({ id: 1 }).onConflictDoNothing();
  await db.update(settings).set({ clinicEnabled: true, businessName: "Orchid", businessAddress: "Jl. Mawar 1", businessPhone: "0361 1", receiptLocale: "en", smtpHost: "mail.test", smtpFrom: "a@orchid.test", smtpUser: "a", smtpPassword: "x" }).where(eq(settings.id, 1));
  await saveOptions(ex(), "site", { address: "https://orchid.test" } as never, c.ownerId, MAIN_BRANCH_ID);
  serviceId = (await c.service({ name: "Facial" })).id;
});
beforeEach(() => { posted.length = 0; broken = false; });
afterAll(async () => { await close(); });

describe("words", () => {
  it("drops a line that has nothing to say, and keeps the rest", () => {
    expect(fill("Hello {client}\nVideo: {meeting}\nBye", { client: "Sari", meeting: "" })).toBe("Hello Sari\nBye");
  });
  it("never lets a name become a link or HTML", () => {
    const text = fill("Hi {client}", { client: "[x](https://evil.test) <b>" });
    expect(toHtml(text, { color: "#000000" })).not.toMatch(/<a |<b>/u);
    expect(toHtml('[a](https://a.test/"onclick=1)', { color: "#000000" })).not.toContain('"onclick');
  });
  it("writes the same text for both channels", () => {
    const text = "# Title\n**bold** word\n- one\n- two\n\n[Open](https://a.test/x)";
    expect(toHtml(text, { color: "#123456" })).toContain('href="https://a.test/x"');
    expect(toHtml(text, { color: "#123456" })).toContain("<ul");
    expect(toPlain(text, "whatsapp")).toBe("*Title*\n*bold* word\n- one\n- two\n\nOpen: https://a.test/x");
  });
});

describe("appointment messages", () => {
  it("goes the way the client asked for, and not at all when they said no", () => {
    const both = { email: true, whatsapp: true };
    const who = { phone: "62812", email: "a@b.co" };
    expect(wayTo({ ...who, remindBy: "email" }, both, true)?.channel).toBe("email");
    expect(wayTo({ ...who, remindBy: "email" }, both, false)?.channel).toBe("whatsapp");
    expect(wayTo({ ...who, remindBy: "whatsapp" }, { email: true, whatsapp: false }, true)?.channel).toBe("email");
    expect(wayTo({ ...who, remindBy: "none" }, both, true)).toBeNull();
  });
  it("waits for the hours messages may go out", () => {
    const zone = pharmacyTimezone();
    const at = (minute: number, day = today()) => instantAt(day, minute, zone).getTime();
    const hours = { from: 480, to: 1200 };
    expect(nextDue(hours, new Date(at(300))).getTime()).toBe(at(480));
    expect(nextDue(hours, new Date(at(700))).getTime()).toBe(at(700));
    expect(nextDue(hours, new Date(at(1300))).getTime()).toBe(at(480, addDays(today(), 1)));
  });
  it("is switched off until the owner switches it on", async () => {
    const who = await person("Off");
    const id = await visit(who);
    await inTx((tx) => queueVisit(tx, "scheduled", id, c.ownerId));
    expect(await of("scheduled", who)).toHaveLength(0);
  });
  it("replaces what was waiting when a visit is cancelled", async () => {
    await on({ scheduled: { email: true, whatsapp: false, staff: false }, cancelled: { email: true, whatsapp: false, staff: true } });
    const who = await person("Move", { remindBy: "email" });
    await db.update(clinicEmployees).set({ email: "dewi@orchid.test", notifyEmail: true }).where(eq(clinicEmployees.userId, c.dewi));
    const id = await visit(who);
    await inTx((tx) => queueVisit(tx, "scheduled", id, c.ownerId));
    await inTx((tx) => queueVisit(tx, "cancelled", id, c.ownerId));
    expect((await of("scheduled", who))[0]).toMatchObject({ status: "skipped", error: "superseded" });
    expect((await of("cancelled", who))[0].body).toContain("Facial");
    expect((await of("staff_cancelled"))[0]).toMatchObject({ recipient: "dewi@orchid.test", employeeId: c.dewi });
    await db.update(messages).set({ status: "skipped" }).where(eq(messages.status, "queued"));
  });
  it("sees a change of time, and not a change of note", async () => {
    const id = await visit(await person("Shape"));
    const before = await visitShape(ex(), id);
    await db.update(tickets).set({ notes: "window seat" }).where(eq(tickets.id, id));
    expect(await visitShape(ex(), id)).toBe(before);
    await db.update(tickets).set({ startsAt: new Date(Date.now() + 86_400_000 * 90), endsAt: new Date(Date.now() + 86_400_000 * 91) }).where(eq(tickets.id, id));
    expect(await visitShape(ex(), id)).not.toBe(before);
  });
  it("tells the addresses in Settings about an online request", async () => {
    await saveOptions(ex(), "site", { address: "https://orchid.test", staffAddress: "https://staff.test", notifyTo: ["desk@orchid.test"], approveByEmail: true } as never, c.ownerId, MAIN_BRANCH_ID);
    const id = await visit(await person("Ask"));
    await db.update(tickets).set({ status: "requested" }).where(eq(tickets.id, id));
    await inTx((tx) => queueRequest(tx, id));
    const [row] = await of("staff_request");
    expect(row.recipient).toBe("desk@orchid.test");
    // Approving asks for a sign-in: the mail opens the app, it does not decide.
    expect(row.body).toContain(`https://staff.test/clinic/requests?ticket=${id}`);
  });
});

describe("reminders", () => {
  it("goes once, the chosen number of days ahead, and again if the visit moves", async () => {
    await on({ reminderDays: [1], reminder: { email: true, whatsapp: false, staff: false } });
    const who = await person("Remind", { remindBy: "email" });
    const id = await visit(who, addDays(today(), 1), 900);
    await db.update(tickets).set({ createdAt: new Date(Date.now() - 5 * 86_400_000) }).where(eq(tickets.id, id));
    await inTx((tx) => queueReminders(tx));
    await inTx((tx) => queueReminders(tx));
    expect(await of("reminder", who)).toHaveLength(1);
    const [{ startsAt }] = await db.select().from(tickets).where(eq(tickets.id, id));
    await db.update(tickets).set({ startsAt: new Date(startsAt!.getTime() + 3_600_000), endsAt: new Date(startsAt!.getTime() + 7_200_000) }).where(eq(tickets.id, id));
    await inTx((tx) => queueReminders(tx));
    expect(await of("reminder", who)).toHaveLength(2);
  });
  it("leaves out somebody who booked after it would have gone", async () => {
    const who = await person("Late", { remindBy: "email" });
    await visit(who, addDays(today(), 1), 720);
    await inTx((tx) => queueReminders(tx));
    expect(await of("reminder", who)).toHaveLength(0);
  });
});

describe("sending", () => {
  it("makes the link only as the email leaves, and keeps no working copy", async () => {
    await db.update(messages).set({ status: "skipped" }).where(eq(messages.status, "queued"));
    await on({ scheduled: { email: true, whatsapp: false, staff: false } });
    const who = await person("Link", { remindBy: "email" });
    const id = await visit(who);
    await inTx((tx) => queueVisit(tx, "scheduled", id, c.ownerId));
    expect(await sendDue(ex())).toEqual({ sent: 1, failed: 0 });
    const token = /https:\/\/orchid\.test\/book\/visit\/([\w-]+)/u.exec(posted[0].text)![1];
    expect(posted[0].html).toContain(token);
    const [row] = await of("scheduled", who);
    expect(row).toMatchObject({ status: "sent", sentBy: null });
    expect(row.body).toContain("{link:visit}");
    expect(row.body).not.toContain(token);
    expect(await db.$count(clientLinks, eq(clientLinks.tokenHash, token))).toBe(0);
    expect(await readLink(ex(), token, "visit")).toMatchObject({ clientId: who, ticketId: id });
    expect(await code(readLink(ex(), token, "review"))).toBe("link_dead");
    expect(await db.$count(ticketLog, and(eq(ticketLog.ticketId, id), eq(ticketLog.action, "message_sent")))).toBe(1);
    // Nothing goes twice.
    expect(await sendDue(ex())).toEqual({ sent: 0, failed: 0 });
  });
  it("tries three times, then says why it stopped", async () => {
    const who = await person("Fail", { remindBy: "email" });
    await inTx(async (tx) => queueVisit(tx, "scheduled", await visitIn(tx, who), c.ownerId));
    broken = true;
    for (let i = 0; i < 3; i += 1) {
      await sendDue(ex());
      await db.update(messages).set({ dueAt: new Date(0) }).where(eq(messages.status, "queued"));
    }
    expect((await of("scheduled", who))[0]).toMatchObject({ status: "failed", attempts: 3, error: "mailbox is full" });
  });
  it("opens a WhatsApp chat once, and writes down who", async () => {
    await on({ scheduled: { email: false, whatsapp: true, staff: false } });
    const who = await person("Chat");
    await inTx(async (tx) => queueVisit(tx, "scheduled", await visitIn(tx, who), c.ownerId));
    const [{ id }] = await of("scheduled", who);
    expect(await sendDue(ex())).toEqual({ sent: 0, failed: 0 });
    const url = await inTx((tx) => openWhatsApp(tx, id, c.dewi));
    expect(url).toMatch(/^https:\/\/wa\.me\/62\d+\?text=/u);
    expect(decodeURIComponent(url)).toContain("https://orchid.test/book/visit/");
    expect((await of("scheduled", who))[0]).toMatchObject({ status: "sent", sentBy: c.dewi });
    expect(await code(inTx((tx) => openWhatsApp(tx, id, c.dewi)))).toBe("message_gone");
  });
  it("drops a message about a visit that is over", async () => {
    const who = await person("Stale");
    const id = await visit(who);
    await inTx((tx) => queueVisit(tx, "scheduled", id, c.ownerId));
    await db.update(tickets).set({ startsAt: new Date(Date.now() - 60_000) }).where(eq(tickets.id, id));
    await runClinicMessages(ex());
    expect((await of("scheduled", who))[0]).toMatchObject({ status: "skipped", error: "too_late" });
  });
  it("sends nothing while the clinic is switched off", async () => {
    await db.update(settings).set({ clinicEnabled: false }).where(eq(settings.id, 1));
    expect(await runClinicMessages(ex())).toBeNull();
    await db.update(settings).set({ clinicEnabled: true }).where(eq(settings.id, 1));
  });
});
async function visitIn(tx: Executor, clientId: string) {
  const [row] = await saveAppointment(tx, { branchId: MAIN_BRANCH_ID, clientId, day: addDays(today(), next++), lines: [{ serviceId, employeeId: c.dewi, startMinute: 600, durationMinutes: 60 }] }, { id: c.ownerId, mayPrice: true });
  return row.id;
}

describe("campaigns", () => {
  const draft = (over: Partial<CampaignInput>): CampaignInput => ({ name: "News", kind: "once", channel: "email", subject: "Hi {client}", body: "Hello {client}, come back", audience: {}, ...over });
  const run = async (over: Partial<CampaignInput>, early = true) => {
    const row = await inTx((tx) => saveCampaign(tx, draft(over), c.ownerId));
    await inTx((tx) => launchCampaign(tx, { id: row.id }));
    if (early) await db.update(campaigns).set({ sendAt: new Date(Date.now() - 1000) }).where(eq(campaigns.id, row.id));
    await inTx((tx) => runCampaigns(tx));
    return row.id;
  };
  const to = async (id: string) => (await db.select().from(messages).where(eq(messages.campaignId, id))).map((m) => m.clientId);

  it("writes only to people who agreed and can be reached", async () => {
    const yes = await person("Yes");
    const never = await person("Never", { promoOptIn: false });
    const left = await person("Left", { unsubscribedAt: new Date() });
    const blank = await person("Blank", { email: null });
    const ids = [yes, never, left, blank];
    const found = await recipients(ex(), { ids }, "email", MAIN_BRANCH_ID);
    expect(Object.fromEntries(found.map((r) => [r.id, r.reason]))).toEqual({ [yes]: null, [never]: "no_opt_in", [left]: "unsubscribed", [blank]: "no_email" });
    const id = await run({ audience: { ids } });
    expect(await to(id)).toEqual([yes]);
    const [row] = await db.select().from(messages).where(eq(messages.campaignId, id));
    expect(row.subject).toBe("Hi Yes");
    expect(row.body).toContain("{link:unsubscribe}");
    // Run again and nobody hears it twice.
    await inTx((tx) => runCampaigns(tx));
    expect(await to(id)).toHaveLength(1);
  });
  it("narrows by last visit and by service", async () => {
    const [old, fresh, none] = [await person("Old"), await person("Fresh"), await person("None")];
    await past(old, 100);
    await past(fresh, 5);
    const ids = [old, fresh, none];
    const who = async (a: object) => (await recipients(ex(), { ids, ...a }, "email", MAIN_BRANCH_ID)).map((r) => r.id);
    expect(await who({ visitedWithinDays: 30 })).toEqual([fresh]);
    expect(await who({ notVisitedForDays: 30 })).toEqual([old]);
    expect(await who({ serviceIds: [serviceId] })).toHaveLength(2);
    expect(await who({ minSpent: 300_000 })).toHaveLength(2);
    expect(await who({ minSpent: 300_001 })).toHaveLength(0);
  });
  it("starts a repeating one a day later", async () => {
    const id = await run({ kind: "birthday" }, false);
    const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id));
    expect(row.status).toBe("active");
    expect(row.sendAt!.getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);
    await inTx((tx) => cancelCampaign(tx, id));
  });
  it("greets a birthday once a year", async () => {
    const [who, other] = [await person("Bday", { birthday: `1990-${today().slice(5)}` }), await person("Other", { birthday: "1990-01-01" })];
    const id = await run({ kind: "birthday", audience: { ids: [who, other] } });
    await inTx((tx) => runCampaigns(tx));
    const got = await to(id);
    expect(got.filter((x) => x === who)).toHaveLength(1);
    await inTx((tx) => cancelCampaign(tx, id));
  });
  it("invites back only somebody with nothing booked", async () => {
    const [gone, booked] = [await person("Gone"), await person("Booked")];
    await past(gone, 43);
    await past(booked, 43);
    await visit(booked);
    const id = await run({ kind: "rebooking", days: 42, audience: { ids: [gone, booked] } });
    expect(await to(id)).toEqual([gone]);
    await inTx((tx) => cancelCampaign(tx, id));
  });
  it("reminds of points once there are enough for a reward", async () => {
    const { saveReward } = await import("@/lib/clinic/loyalty");
    await inTx((tx) => saveReward(tx, { kind: "discount", points: 100, amount: 50_000 }));
    const [rich, poor] = [await person("Rich"), await person("Poor")];
    await db.insert(loyaltyEntries).values([{ clientId: rich, delta: 120, kind: "manual", comment: "x", createdBy: c.ownerId }, { clientId: poor, delta: 20, kind: "manual", comment: "x", createdBy: c.ownerId }]);
    const id = await run({ kind: "loyalty", body: "You have {points} points", audience: { ids: [rich, poor] } });
    expect(await to(id)).toEqual([rich]);
    expect((await db.select().from(messages).where(eq(messages.campaignId, id)))[0].body).toContain("You have 120 points");
    await inTx((tx) => cancelCampaign(tx, id));
  });
  it("cannot be rewritten once started, and stops what has not gone", async () => {
    const who = await person("Stop");
    const id = await run({ audience: { ids: [who] } });
    expect(await code(inTx((tx) => saveCampaign(tx, { id, ...draft({}) }, c.ownerId)))).toBe("campaign_started");
    await inTx((tx) => cancelCampaign(tx, id));
    expect((await db.select().from(messages).where(eq(messages.campaignId, id)))[0]).toMatchObject({ status: "skipped", error: "campaign_cancelled" });
    expect(await code(inTx((tx) => cancelCampaign(tx, id)))).toBe("campaign_over");
  });
  it("wants an address before marketing goes by email", async () => {
    await db.update(settings).set({ businessAddress: null }).where(eq(settings.id, 1));
    const row = await inTx((tx) => saveCampaign(tx, draft({}), c.ownerId));
    expect(await code(inTx((tx) => launchCampaign(tx, { id: row.id })))).toBe("address_missing");
    await db.update(settings).set({ businessAddress: "Jl. Mawar 1" }).where(eq(settings.id, 1));
  });
});

describe("review requests", () => {
  it("asks some days after a paid visit, and never the same person too often", async () => {
    await saveOptions(ex(), "reviews", { enabled: true, afterDays: 2, everyDays: 90 } as never, c.ownerId, MAIN_BRANCH_ID);
    const who = await person("Rate", { remindBy: "email" });
    await past(who, 4);
    await past(who, 3);
    await past(await person("Soon"), 1);
    await inTx((tx) => queueReviews(tx));
    await inTx((tx) => queueReviews(tx));
    expect(await of("review", who)).toHaveLength(1);
    expect((await of("review", who))[0].body).toContain("{link:review}");
  });
});

describe("links", () => {
  it("follow a client who was merged into another profile", async () => {
    const [gone, kept] = [await person("Dup"), await person("Kept")];
    const token = await createLink(ex(), { kind: "account", clientId: gone });
    await db.update(clients).set({ mergedInto: kept, archivedAt: new Date() }).where(eq(clients.id, gone));
    expect((await readLink(ex(), token, "account")).clientId).toBe(kept);
  });
  it("stop working when they run out", async () => {
    const token = await createLink(ex(), { kind: "account", clientId: await person("Expired"), days: 0 });
    expect(await code(readLink(ex(), token, "account"))).toBe("link_dead");
  });
});

it("puts the clinic's logo in the email itself", async () => {
  const { composeMail, mailSetup } = await import("@/lib/clinic/mail");
  const [logo] = await db.insert(clinicImages).values({ kind: "logo", mime: "image/png", bytes: Buffer.from([1]), createdBy: c.ownerId }).returning();
  const mail = await composeMail(ex(), await mailSetup(ex()), { to: "a@b.co", subject: "Hi\r\nBcc: x@y.z", text: "Hello" });
  expect(mail.html).toContain(`cid:${logo.id}`);
  expect(mail.attachments).toHaveLength(1);
  expect(mail.subject).not.toMatch(/[\r\n]/u);
});
