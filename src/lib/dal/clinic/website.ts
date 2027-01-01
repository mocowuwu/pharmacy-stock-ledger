import "server-only";

import { and, asc, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clients, clinicEmployees, clinicImages, reviews, serviceCategories, services, tickets } from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import { clinicCards } from "@/lib/branches/branches";
import { happenedAt, listedAt, staffListedAt } from "@/lib/branches/separate";
import { servicesAt } from "@/lib/clinic/book";
import { picturesOf } from "@/lib/clinic/pictures";
import { getCurrentSession } from "@/lib/dal/session";
import { publicClinic } from "./public";

/** What clients said and let the clinic show, by first name only, newest first. */
async function shownReviews(db: Database, home: string, limit: number) {
  // Said about a visit to this clinic, or about no visit by one of its own clients.
  const here = or(happenedAt(tickets.branchId, home), and(isNull(reviews.ticketId), listedAt(clients, home)));
  const [rows, [all]] = await Promise.all([
    db
      .select({ id: reviews.id, stars: reviews.stars, comment: reviews.comment, name: clients.firstName, at: reviews.createdAt })
      .from(reviews)
      .innerJoin(clients, eq(clients.id, reviews.clientId))
      .leftJoin(tickets, eq(tickets.id, reviews.ticketId))
      .where(and(isNotNull(reviews.shownAt), eq(reviews.mayShow, true), here))
      .orderBy(desc(reviews.createdAt), desc(reviews.id))
      .limit(limit),
    // Of everybody who answered, not only of the ones picked to be shown.
    db.select({ n: sql<number>`count(*)::int`, average: sql<number>`coalesce(round(avg(${reviews.stars}), 1), 0)::float` }).from(reviews)
      .innerJoin(clients, eq(clients.id, reviews.clientId))
      .leftJoin(tickets, eq(tickets.id, reviews.ticketId))
      .where(here),
  ]);
  return { rows, count: all.n, average: all.average };
}
export type ShownReviews = Awaited<ReturnType<typeof shownReviews>>;

/** The reviews alone, for a page the clinic puts inside a website of its own. */
export async function reviewsPage(wanted?: string) {
  const clinic = await publicClinic(wanted);
  if (!clinic.on || !clinic.options.website.reviews) return null;
  return { name: clinic.name, color: clinic.options.site.color, reviews: await shownReviews(clinic.db, clinic.home, 12) };
}

/**
 * The clinic's one-page website. Until it is published only somebody who
 * could publish it sees anything, marked as a preview.
 */
export async function websitePage(wanted?: string) {
  const clinic = await publicClinic(wanted);
  const { home, own } = clinic;
  const { website, site } = clinic.options;
  const shown = clinic.on && website.published;
  if (!shown) {
    const session = await getCurrentSession();
    if (!clinic.on || !session || !can(session.grant, "clinic.manage")) return null;
    if (own && !session.branches.some((branch) => branch.id === own)) return null;
  }
  const { db } = clinic;
  const [said, listed, doneHere, team, pictures, clinics] = await Promise.all([
    website.reviews ? shownReviews(db, home, 6) : null,
    db
      .select({ id: services.id, name: services.name, description: services.clientDescription, minutes: services.durationMinutes, price: services.price })
      .from(services)
      .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
      .where(and(isNull(services.archivedAt), isNull(serviceCategories.archivedAt), eq(services.onlineBookable, true), listedAt(services, home)))
      .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name), asc(services.sortOrder), asc(services.name)),
    own ? servicesAt(db, own) : () => true,
    db
      .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, title: clinicEmployees.title, bio: clinicEmployees.bio })
      .from(clinicEmployees)
      .where(and(eq(clinicEmployees.active, true), eq(clinicEmployees.onSite, true), staffListedAt(home)))
      .orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName))
      .limit(4),
    db
      .select({ id: clinicImages.id, kind: clinicImages.kind, ownerId: clinicImages.ownerId, caption: clinicImages.caption })
      .from(clinicImages)
      .where(picturesOf(home))
      .orderBy(asc(clinicImages.sortOrder), asc(clinicImages.createdAt)),
    // One that is kept separate speaks of itself alone.
    own ? [] : clinicCards(db),
  ]);
  const offered = listed.filter((s) => doneHere(s.id));
  const picked = website.serviceIds.map((id) => offered.find((s) => s.id === id)).filter((s) => s != null);
  return {
    own, name: clinic.name, phone: clinic.phone, address: clinic.address,
    /** Each clinic with its address, once there is more than one to find. */
    clinics: clinics.length > 1 ? clinics : [],
    logo: clinic.logo, color: site.color, analyticsId: shown ? site.analyticsId : null,
    preview: !shown, website, booking: clinic.bookingOn, gifts: clinic.options.onlineGifts.enabled, accounts: site.accounts,
    services: website.services ? (picked.length ? picked : offered.slice(0, 4)).map((s) => ({ ...s, price: clinic.showPrices ? s.price : null })) : [],
    team: website.team ? team.map((e) => ({ ...e, photo: pictures.find((p) => p.kind === "employee" && p.ownerId === e.id)?.id ?? null })) : [],
    gallery: website.gallery ? pictures.filter((p) => p.kind === "gallery").slice(0, 8) : [],
    reviews: said?.rows.length ? said : null,
  };
}
export type Website = NonNullable<Awaited<ReturnType<typeof websitePage>>>;
