import "server-only";

import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { clinicEmployees, clinicImages, giftCardOrders, kiosks, serviceCategories, services } from "@/db/schema";
import { AuthEvents, recordAudit } from "@/lib/audit";
import { listedAt, staffListedAt } from "@/lib/branches/separate";
import { can } from "@/lib/auth/permissions";
import { clearSessionCookie, revokeSession } from "@/lib/auth/session";
import type { ImageKind, Tender } from "@/lib/clinic/enums";
import { loadSettings } from "@/lib/clinic/book";
import { ClinicError } from "@/lib/clinic/errors";
import { IMAGE_MIMES, MAX_IMAGE_BYTES, sniff } from "@/lib/clinic/files";
import { cancelGiftOrder, listGiftOrders, payGiftOrder } from "@/lib/clinic/gift-orders";
import { createKiosk, listKiosks, revokeKiosk } from "@/lib/clinic/kiosk";
import { picturesOf } from "@/lib/clinic/pictures";
import { assertKnown } from "../branches";
import { keepKioskKey } from "./desk";
import { publicClinic } from "./public";
import { assertMine, clinicRead, clinicWrite, sendSoon } from "./write";

/**
 * A clinic's name and logo as clients see them, whether links to it can be sent,
 * and which clinic such a link has to name while each has pages of its own.
 */
export async function clinicLook(at?: string) {
  const t = await getTranslations();
  const { name, business, logo, options, own } = await publicClinic(at);
  // The sign-in screen is everybody's, so it says the business.
  return { brand: (at ? name : business) ?? t("app.name"), logo, links: options.site.address != null, own };
}

/* --------------------------------------------------------------- pictures */

export async function listImages(kinds: readonly ImageKind[]) {
  const { db, session } = await clinicRead("clinic.view");
  return db
    .select({ id: clinicImages.id, kind: clinicImages.kind, ownerId: clinicImages.ownerId, caption: clinicImages.caption })
    .from(clinicImages)
    .where(and(inArray(clinicImages.kind, [...kinds]), picturesOf(session.branch.id)))
    .orderBy(asc(clinicImages.sortOrder), asc(clinicImages.createdAt));
}
export type ImageRow = Awaited<ReturnType<typeof listImages>>[number];

/** Of these there is one at a time: a new one takes the old one's place. */
const SINGLE: readonly ImageKind[] = ["logo", "kiosk", "employee", "category"];
const MOST: Partial<Record<ImageKind, number>> = { gallery: 8, gift_card: 12 };

/** A picture anybody may see: these are shown on the public pages and in emails. */
export async function addImage(input: { kind: ImageKind; ownerId?: string | null; caption?: string | null; bytes: Uint8Array }) {
  const mime = sniff(input.bytes, IMAGE_MIMES);
  if (!mime) throw new ClinicError("photo_type");
  if (input.bytes.length > MAX_IMAGE_BYTES) throw new ClinicError("photo_too_large");
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      const ownerId = input.ownerId || null;
      // A picture goes with the settings it belongs to: this clinic's own, or the ones they all share.
      const { branchId } = await loadSettings(tx, session.branch.id);
      const alike = and(eq(clinicImages.kind, input.kind), ownerId ? eq(clinicImages.ownerId, ownerId) : and(isNull(clinicImages.ownerId), eq(clinicImages.branchId, branchId)), isNull(clinicImages.removedAt));
      if (SINGLE.includes(input.kind)) await tx.update(clinicImages).set({ removedAt: new Date() }).where(alike);
      const count = await tx.$count(clinicImages, alike);
      const most = MOST[input.kind];
      if (most && count >= most) throw new ClinicError("too_many_pictures", { max: most });
      const [row] = await tx
        .insert(clinicImages)
        .values({ branchId, kind: input.kind, ownerId, caption: input.caption?.trim().slice(0, 200) || null, mime, bytes: input.bytes, sortOrder: count, createdBy: session.user.id })
        .returning({ id: clinicImages.id });
      return row;
    },
    (row) => ({ action: "picture_added", entityType: "images", entityId: row.id, after: { kind: input.kind } }),
  );
}

export async function removeImage(id: string) {
  return clinicWrite(
    "clinic.manage",
    (tx, session) => tx.update(clinicImages).set({ removedAt: new Date() }).where(and(eq(clinicImages.id, id), picturesOf(session.branch.id))),
    () => ({ action: "picture_removed", entityType: "images", entityId: id }),
  );
}

/** For anybody, signed in or not. Only the clinic's own pictures live in this table; clients' photos are elsewhere. */
export async function publicImage(id: string) {
  const { db, on } = await publicClinic();
  if (!on) return null;
  const [row] = await db.select({ mime: clinicImages.mime, bytes: clinicImages.bytes }).from(clinicImages).where(and(eq(clinicImages.id, id), isNull(clinicImages.removedAt)));
  return row ?? null;
}

/* ------------------------------------------------------ what is offered online */

/** Every service of the open clinic in the order clients see it, and whether they see it at all. */
export async function onlineOffer() {
  const { db, session } = await clinicRead("clinic.manage");
  const at = session.branch.id;
  const [categories, rows, people] = await Promise.all([
    db.select({ id: serviceCategories.id, name: serviceCategories.name }).from(serviceCategories).where(and(isNull(serviceCategories.archivedAt), listedAt(serviceCategories, at))).orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name)),
    db.select({ id: services.id, name: services.name, categoryId: services.categoryId, online: services.onlineBookable }).from(services).where(and(isNull(services.archivedAt), eq(services.days, 1), listedAt(services, at))).orderBy(asc(services.sortOrder), asc(services.name)),
    db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, online: clinicEmployees.onlineBookable, onBook: clinicEmployees.onBook }).from(clinicEmployees).where(and(eq(clinicEmployees.active, true), staffListedAt(at))).orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName)),
  ]);
  return { categories: categories.map((c) => ({ ...c, services: rows.filter((s) => s.categoryId === c.id) })), people: people.filter((p) => p.onBook) };
}

/** Saves the order things are listed in and which of them clients may book. */
export async function saveOnlineOffer(input: { categoryIds: string[]; services: Array<{ id: string; online: boolean }>; people: Array<{ id: string; online: boolean }> }) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      await assertKnown(tx, session, serviceCategories, input.categoryIds);
      await assertKnown(tx, session, services, input.services.map((s) => s.id));
      // One order everywhere, so rows are locked the same way round each time.
      const place = new Map(input.categoryIds.map((id, i) => [id, i]));
      for (const id of [...place.keys()].sort()) await tx.update(serviceCategories).set({ sortOrder: place.get(id)! }).where(eq(serviceCategories.id, id));
      const at = new Map(input.services.map((s, i) => [s.id, { sortOrder: i, onlineBookable: s.online }]));
      for (const id of [...at.keys()].sort()) await tx.update(services).set(at.get(id)!).where(and(eq(services.id, id), eq(services.days, 1)));
      const who = new Map(input.people.map((p, i) => [p.id, { sortOrder: i, onlineBookable: p.online }]));
      for (const id of [...who.keys()].sort()) await tx.update(clinicEmployees).set(who.get(id)!).where(eq(clinicEmployees.userId, id));
    },
    () => ({ action: "online_offer_changed", entityType: "settings", after: { online: input.services.filter((s) => s.online).length } }),
  );
}

/* ----------------------------------------------------------------- kiosks */

export async function readKiosks() {
  const { db, session } = await clinicRead("clinic.manage");
  return listKiosks(db, session.branch.id);
}
export async function addKiosk(name: string) {
  return clinicWrite("clinic.manage", (tx, session) => createKiosk(tx, name, session.branch.id, session.user.id), (row) => ({ action: "kiosk_added", entityType: "kiosks", entityId: row.id, after: { name } }));
}
export async function endKiosk(id: string) {
  return clinicWrite("clinic.manage", async (tx, session) => { await assertMine(tx, session, kiosks, id); return revokeKiosk(tx, id); }, () => ({ action: "kiosk_revoked", entityType: "kiosks", entityId: id }));
}

/**
 * Turns the device in somebody's hands into the kiosk. Their own sign-in ends
 * here: a tablet left with clients must not have the clinic's menu one tap away.
 */
export async function becomeKiosk(name: string) {
  const { session } = await clinicRead("clinic.manage");
  const { token } = await addKiosk(name);
  await revokeSession(session.sessionId);
  await recordAudit({ action: AuthEvents.signedOut, userId: session.user.id, actorLabel: session.user.username });
  await clearSessionCookie();
  await keepKioskKey(token);
}

/* ------------------------------------------------------- gift card orders */

export async function readGiftOrders() {
  const { session, db } = await clinicRead("clinic.checkout");
  const rows = await listGiftOrders(db, session.branch.id);
  // The number is as good as money, so it is shown to those who look after balances.
  const codes = can(session.grant, "clinic.balance");
  return rows.map((r) => ({ ...r, code: codes ? r.code : null }));
}
export async function waitingGiftOrders() {
  const { db, session } = await clinicRead("clinic.checkout");
  return db.$count(giftCardOrders, and(eq(giftCardOrders.status, "waiting"), listedAt(giftCardOrders, session.branch.id)));
}
export async function takeGiftPayment(input: { orderId: string; tender: Tender; tenderName?: string | null }) {
  const paid = await clinicWrite(
    "clinic.checkout",
    (tx, session) => payGiftOrder(tx, { ...input, branchId: session.branch.id }, { id: session.user.id, isPharmacist: session.user.isPharmacist, mayPrice: can(session.grant, "clinic.price") }),
    (order) => ({ action: "gift_order_paid", entityType: "gift_card_orders", entityId: order.id, after: { number: order.orderNumber, amount: order.amount } }),
  );
  sendSoon();
  return { ticketId: paid.ticketId };
}
export async function dropGiftOrder(id: string) {
  return clinicWrite("clinic.checkout", (tx, session) => cancelGiftOrder(tx, id, session.branch.id, session.user.id), (order) => ({ action: "gift_order_cancelled", entityType: "gift_card_orders", entityId: id, after: { number: order.orderNumber } }));
}
