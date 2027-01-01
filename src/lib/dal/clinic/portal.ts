import "server-only";

import { and, desc, eq, isNull } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import type { Database } from "@/db";
import { clientLinks, clients, forms, reviews, tickets } from "@/db/schema";
import { listedIds } from "@/lib/branches/separate";
import { cookieSecureFor } from "@/lib/auth/session";
import { addDay } from "@/lib/attendance/schedule";
import { takeForm, type FormAnswers, type FormFileInput } from "@/lib/clinic/answers";
import { clientBalance } from "@/lib/clinic/checkout";
import { ClinicError } from "@/lib/clinic/errors";
import { createLink, linkHash, readLink, spendLink } from "@/lib/clinic/links";
import { pointsBalance } from "@/lib/clinic/loyalty";
import { looksLikeEmail, mailSetup } from "@/lib/clinic/mail";
import { normalisePhone } from "@/lib/clinic/phone";
import {
  cancelVisit, clientOfSession, confirmVisit, endClientSession, giveReview, moveSlots, moveVisit, sendAccountLink, setAccountPassword, signInClient, startClientSession,
  visitOf, visitsOf,
} from "@/lib/clinic/portal";
import { today } from "@/lib/format/date";
import { limited, noteFrom, openClinic, publicClinic, shaped, type PublicClinic } from "./public";
import { sendSoon } from "./write";

/**
 * A client's own pages. There is no staff account here and no permission to
 * check: what a visitor may do follows from whose link they opened, or whose
 * password they know, and every function works that out for itself. A ticket or
 * a client id sent by the page is only ever used together with that.
 */

const COOKIE = "clinic_client";
const token = z.string().min(20).max(64);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
/** By the link in a message, or signed in and naming one of their own visits. */
const access = z.union([z.object({ token }), z.object({ ticketId: z.uuid() })]);
export type VisitAccess = z.infer<typeof access>;

export async function whoIs(db: Database) {
  const id = await clientOfSession(db, (await cookies()).get(COOKIE)?.value);
  if (!id) return null;
  const [client] = await db
    .select({ id: clients.id, branchId: clients.branchId, firstName: clients.firstName, lastName: clients.lastName, phone: clients.phone, email: clients.email, address: clients.address, birthday: clients.birthday, remindBy: clients.remindBy, promoOptIn: clients.promoOptIn })
    .from(clients)
    .where(eq(clients.id, id));
  return client ?? null;
}

/** Somebody signed in is at the clinic that keeps their profile. */
async function signedIn() {
  const { db } = await openClinic();
  const me = await whoIs(db);
  const clinic = await openClinic(me?.branchId);
  if (!me || !clinic.options.site.accounts) throw new ClinicError("sign_in_first");
  return { ...clinic, me };
}

async function reach(input: unknown) {
  const by = shaped(access, input);
  if ("ticketId" in by) {
    const { db, me, ...rest } = await signedIn();
    return { ...rest, db, clientId: me.id, ticketId: by.ticketId };
  }
  const clinic = await openClinic();
  const link = await readLink(clinic.db, by.token, "visit");
  if (!link.ticketId) throw new ClinicError("link_dead");
  return { ...clinic, clientId: link.clientId, ticketId: link.ticketId };
}

/** Runs a client's change, notes it, and sends what it wrote. */
async function act(input: unknown, action: string, run: (tx: Database, who: { clientId: string; ticketId: string }) => Promise<void>) {
  await limited("visit", 30, 15);
  const { db, clientId, ticketId } = await reach(input);
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    await run(tx, { clientId, ticketId });
    await noteFrom(tx, "client page", action, "tickets", ticketId);
  });
  sendSoon();
}

/**
 * Whose page a link opens: the clinic the visit is at, or the one that keeps the
 * client's profile. A link that ran out still says whom to call; one that never
 * was falls to the main clinic.
 */
export async function clinicOfLink(key: string): Promise<PublicClinic> {
  const main = await publicClinic();
  if (!main.own) return main;
  const [link] = await main.db
    .select({ visit: tickets.branchId, home: clients.branchId })
    .from(clientLinks)
    .innerJoin(clients, eq(clients.id, clientLinks.clientId))
    .leftJoin(tickets, eq(tickets.id, clientLinks.ticketId))
    .where(eq(clientLinks.tokenHash, linkHash(key)));
  return publicClinic(link?.visit ?? link?.home);
}

/** A page's own answer to a dead or foreign link: nothing, and no reason given. */
async function orNothing<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ClinicError) return null;
    throw error;
  }
}

export const visitPage = (by: VisitAccess) =>
  orNothing(async () => {
    const { db, clientId, ticketId } = await reach(by);
    return visitOf(db, clientId, ticketId);
  });

export const sayComing = (by: unknown) => act(by, "confirmed_online", (tx, w) => confirmVisit(tx, w.clientId, w.ticketId));
export const callOff = (by: unknown, reason: unknown) => act(by, "cancelled_online", (tx, w) => cancelVisit(tx, w.clientId, w.ticketId, shaped(z.string().max(300).nullish(), reason)));
export const moveTo = (by: unknown, to: unknown) => {
  const { day: on, minute } = shaped(z.object({ day, minute: z.number().int().min(0).max(1440) }), to);
  return act(by, "moved_online", (tx, w) => moveVisit(tx, w.clientId, { ticketId: w.ticketId, day: on, minute }));
};

/** A week of other times for one visit. */
export async function moveWeek(by: unknown, from: unknown) {
  const firstDay = shaped(day, from);
  const { db, clientId, ticketId } = await reach(by);
  const days: Array<{ day: string; slots: Awaited<ReturnType<typeof moveSlots>> }> = [];
  for (let i = 0; i < 7; i += 1) {
    const at = addDay(firstDay, i);
    const slots = at < today() ? [] : await moveSlots(db, clientId, ticketId, at).catch((error) => {
      if (error instanceof ClinicError && error.code === "day_not_offered") return [];
      throw error;
    });
    days.push({ day: at, slots });
  }
  return days;
}

/* ------------------------------------------------------------------ forms */

/** A form this visit still needs, as a link of its own. */
export async function openForm(by: unknown, form: unknown) {
  const formId = shaped(z.uuid(), form);
  const { db, clientId, ticketId } = await reach(by);
  const visit = await visitOf(db, clientId, ticketId);
  if (!visit.forms.some((f) => f.id === formId)) throw new ClinicError("form_not_found");
  return createLink(db, { kind: "form", clientId, ticketId, formId, days: 1 });
}

export const formPage = (key: string) =>
  orNothing(async () => {
    const { db } = await openClinic();
    const link = await readLink(db, key, "form");
    if (link.usedAt || !link.formId) return { done: true as const };
    const [form] = await db.select().from(forms).where(and(eq(forms.id, link.formId), isNull(forms.archivedAt)));
    const [client] = await db.select().from(clients).where(eq(clients.id, link.clientId));
    if (!form || form.draft || !client) return null;
    return {
      done: false as const, name: client.firstName,
      form: { id: form.id, name: form.name, subheading: form.subheading, color: form.color, fields: form.fields, showLogo: form.showLogo },
      known: { name: `${client.firstName} ${client.lastName}`.trim(), phone: client.phone, email: client.email, address: client.address, birthday: client.birthday },
    };
  });

export async function answerForm(key: unknown, input: { answers: FormAnswers; files: FormFileInput[] }) {
  await limited("form", 20, 15);
  const { db } = await openClinic();
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const link = await readLink(tx, shaped(token, key), "form");
    const [form] = link.formId ? await tx.select().from(forms).where(eq(forms.id, link.formId)) : [];
    if (!form) throw new ClinicError("form_not_found");
    // Spent first: the same form sent twice at once is taken once.
    await spendLink(tx, key as string);
    const row = await takeForm(tx, { form, clientId: link.clientId, ticketId: link.ticketId, ...input, takenBy: null });
    await noteFrom(tx, "client page", "form_filled", "form_responses", row.id);
  });
}

/* ---------------------------------------------------------------- reviews */

export const reviewPage = (key: string) =>
  orNothing(async () => {
    const { db } = await openClinic();
    const link = await readLink(db, key, "review");
    const [client] = await db.select({ name: clients.firstName }).from(clients).where(eq(clients.id, link.clientId));
    const visit = link.ticketId ? await orNothing(() => visitOf(db, link.clientId, link.ticketId!)) : null;
    return { done: link.usedAt != null, name: client?.name ?? "", services: visit?.services ?? [], employees: visit?.employees ?? [], day: visit?.day ?? null };
  });

export async function leaveReview(key: unknown, input: unknown) {
  const { stars, comment, mayShow } = shaped(z.object({ stars: z.number().int(), comment: z.string().max(2000).nullish(), mayShow: z.boolean().default(false) }), input);
  await limited("review", 20, 15);
  const { db } = await openClinic();
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const link = await readLink(tx, shaped(token, key), "review");
    await spendLink(tx, key as string);
    const saved = await giveReview(tx, { clientId: link.clientId, ticketId: link.ticketId, stars, comment, mayShow });
    await noteFrom(tx, "client page", "review_left", "reviews", saved.id, { stars });
    return { google: saved.google };
  });
}

/** They pressed the button that opens Google. Whether they then wrote there, nobody here can see. */
export async function wentToGoogle(key: unknown) {
  const { db } = await openClinic();
  const link = await readLink(db, shaped(token, key), "review");
  const [mine] = await db.select({ id: reviews.id }).from(reviews).where(and(eq(reviews.clientId, link.clientId), link.ticketId ? eq(reviews.ticketId, link.ticketId) : isNull(reviews.ticketId))).orderBy(desc(reviews.createdAt)).limit(1);
  if (mine) await db.update(reviews).set({ wentPublic: true }).where(eq(reviews.id, mine.id));
}

/* ------------------------------------------------------------ no more mail */

export const stopPage = (key: string) =>
  orNothing(async () => {
    const { db } = await openClinic();
    const link = await readLink(db, key, "unsubscribe");
    const [client] = await db.select({ stopped: clients.unsubscribedAt }).from(clients).where(eq(clients.id, link.clientId));
    return { stopped: client?.stopped != null };
  });

export async function stopMessages(key: unknown, stop: unknown) {
  const { db } = await openClinic();
  const link = await readLink(db, shaped(token, key), "unsubscribe");
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    await tx.update(clients).set({ unsubscribedAt: stop === true ? new Date() : null, updatedAt: new Date() }).where(eq(clients.id, link.clientId));
    await noteFrom(tx, "client page", stop === true ? "unsubscribed" : "resubscribed", "clients", link.clientId);
  });
}

/* --------------------------------------------------------------- accounts */

async function remember(key: string) {
  (await cookies()).set(COOKIE, key, { httpOnly: true, sameSite: "lax", path: "/book", maxAge: 30 * 86_400, secure: cookieSecureFor((await headers()).get("x-forwarded-proto")) });
}

export async function clientSignIn(input: unknown) {
  const { clinic, ...typed } = shaped(z.object({ clinic: z.uuid().nullish(), who: z.string().min(1).max(200), password: z.string().min(1).max(200) }), input);
  await limited("sign-in", 15, 15);
  const { db, options, own } = await openClinic(clinic);
  const at = own && own === clinic ? own : null;
  if ((at || !own) && !options.site.accounts) throw new ClinicError("accounts_off");
  // Outside a transaction on purpose: a refusal must not undo the count of failures.
  const found = await signInClient(db, typed, at);
  if (!found) throw new ClinicError("wrong_sign_in");
  if (!(await openClinic(found.branchId)).options.site.accounts) throw new ClinicError("accounts_off");
  await remember(await startClientSession(db, found.clientId));
}

export async function clientSignOut() {
  const key = (await cookies()).get(COOKIE)?.value;
  const { db } = await publicClinic();
  if (key) await endClientSession(db, key);
  (await cookies()).delete({ name: COOKIE, path: "/book" });
}

/** Says the same whoever asks. */
export async function askAccountLink(input: unknown, clinic?: unknown) {
  const email = shaped(z.string().max(200), input);
  const wanted = shaped(z.uuid().nullish(), clinic);
  await limited("account-link", 5, 60);
  const { db, options, own } = await openClinic(wanted);
  const at = own && own === wanted ? own : null;
  if ((at || !own) && !options.site.accounts) throw new ClinicError("accounts_off");
  if (!looksLikeEmail(email)) throw new ClinicError("invalid_email");
  await sendAccountLink(db, email, at);
  sendSoon();
}

export const joinPage = (key: string) =>
  orNothing(async () => {
    const { db, on, options } = await clinicOfLink(key);
    if (!on || !options.site.accounts) return null;
    const link = await readLink(db, key, "account");
    if (link.usedAt) return null;
    const [client] = await db.select({ name: clients.firstName, phone: clients.phone, email: clients.email }).from(clients).where(eq(clients.id, link.clientId));
    return client ?? null;
  });

export async function joinWithPassword(key: unknown, input: unknown) {
  const password = shaped(z.string().max(200), input);
  await limited("join", 10, 15);
  const { db, on, options } = await clinicOfLink(shaped(token, key));
  if (!on || !options.site.accounts) throw new ClinicError("accounts_off");
  const session = await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const link = await readLink(tx, shaped(token, key), "account");
    await setAccountPassword(tx, link.clientId, password);
    await spendLink(tx, key as string);
    await noteFrom(tx, "client page", "account_made", "clients", link.clientId);
    return startClientSession(tx, link.clientId);
  });
  await remember(session);
}

export async function accountPage(wanted?: string) {
  const { db } = await publicClinic();
  const who = await whoIs(db);
  // Without a clinic in the address, the one that keeps their profile.
  const clinic = await publicClinic(wanted ?? who?.branchId);
  if (!clinic.on || !clinic.options.site.accounts) return { clinic, on: false as const };
  const me = who && (!clinic.own || (await listedIds(db, clients, [who.id], clinic.own)).size) ? who : null;
  const setup = await mailSetup(db, clinic.home);
  if (!me) return { clinic, on: true as const, me: null, mail: setup.configured && setup.site != null };
  const [upcoming, past, points, balance] = await Promise.all([
    visitsOf(clinic.db, me.id, { upcoming: true }), visitsOf(clinic.db, me.id, { upcoming: false, limit: 20 }), pointsBalance(clinic.db, me.id), clientBalance(clinic.db, me.id),
  ]);
  return { clinic, on: true as const, me, mail: false, upcoming, past, points: clinic.options.loyalty.enabled ? points : null, balance };
}

const detailsInput = z.object({
  phone: z.string().max(40), email: z.string().max(200).nullish(), address: z.string().max(500).nullish(), birthday: day.nullish(),
  remindBy: z.enum(["whatsapp", "email", "none"]), promoOptIn: z.boolean(),
});
/** Their own contact details. The name stays: it is what the clinic knows them by. */
export async function saveMyDetails(input: unknown) {
  const typed = shaped(detailsInput, input);
  const { db, me } = await signedIn();
  const phone = normalisePhone(typed.phone);
  if (!phone) throw new ClinicError("invalid_phone");
  if (typed.email && !looksLikeEmail(typed.email)) throw new ClinicError("invalid_email");
  if (typed.birthday && typed.birthday > today()) throw new ClinicError("invalid_birthday");
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    await tx
      .update(clients)
      .set({
        phone, email: typed.email?.trim().toLowerCase() || null, address: typed.address?.trim() || null, birthday: typed.birthday || null, remindBy: typed.remindBy,
        promoOptIn: typed.promoOptIn, ...(typed.promoOptIn && !me.promoOptIn && { unsubscribedAt: null }), updatedAt: new Date(),
      })
      .where(eq(clients.id, me.id));
    await noteFrom(tx, "client page", "client_details_changed", "clients", me.id);
  });
}
