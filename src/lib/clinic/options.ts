import { z } from "zod";
import type { Database } from "@/db/client";
import { clinicSettings } from "@/db/schema";
import { eq } from "drizzle-orm";
import { loadSettings } from "./book";
import { CONFIRMATIONS, REAL_TENDERS, TILE_FILLS } from "./enums";
import { ClinicError } from "./errors";

/**
 * The owner's settings beyond the first screenful, kept as one JSON column.
 *
 * Every field has its default here, and a section that does not parse falls
 * back to its defaults alone: a bad value can lose one setting, never a screen.
 */

const whole = (min: number, max: number, start: number) => z.number().int().min(min).max(max).default(start);
const section = <T extends z.ZodObject>(schema: T) => {
  const start = schema.parse({});
  return schema.default(start as never).catch(start as never);
};

export const PAYMENT_TYPE_LIMIT = 30;

const loyalty = z.object({
  enabled: z.boolean().default(false),
  /** `servicePoints` points for every `servicePer` rupiah of services. 0 is off. */
  servicePer: whole(0, 1_000_000_000, 100_000),
  servicePoints: whole(0, 100_000, 1),
  productPer: whole(0, 1_000_000_000, 100_000),
  productPoints: whole(0, 100_000, 1),
  /** To whoever sent a new client, once per client. */
  referralPoints: whole(0, 1_000_000, 0),
});

const giftCards = z.object({
  /** A used-up card may be loaded and sold again under its old number. */
  allowResell: z.boolean().default(false),
  requireExpiry: z.boolean().default(false),
  /** Fills in an expiry this many months out; 0 leaves it blank. */
  autoExpiryMonths: whole(0, 120, 0),
  quickAmounts: z.array(z.number().int().positive()).max(8).default([100_000, 250_000, 500_000, 1_000_000]),
});

const payments = z.object({
  /** What the desk is offered, in order. A `lainnya` entry carries its own name. */
  types: z
    .array(z.object({ tender: z.enum(REAL_TENDERS), name: z.string().trim().max(40).nullable().default(null) }))
    .max(PAYMENT_TYPE_LIMIT)
    .default(REAL_TENDERS.filter((t) => t !== "lainnya").map((tender) => ({ tender, name: null }))),
  /** Starts the picker empty, so nobody closes a ticket as cash by habit. */
  blankFirst: z.boolean().default(false),
});

const tickets = z.object({
  /** A visit paid for days later counts on the day it happened. */
  closeOnVisitDay: z.boolean().default(false),
  /** Tips offered with one press, in percent. Empty offers none. */
  tipPercents: z.array(z.number().int().min(1).max(100)).max(3).default([]),
  /** What the percentage is of. */
  tipBase: z.enum(["services", "ticket"]).default("services"),
});

const drawer = z.object({
  /** The next count starts from what the last one found; off starts each day at `startAmount`. */
  carryOver: z.boolean().default(true),
  startAmount: whole(0, 1_000_000_000, 0),
  /** The pharmacy's till and the clinic's desk use the same drawer. */
  includePharmacy: z.boolean().default(true),
  includeContractors: z.boolean().default(true),
  denominations: z
    .array(z.number().int().positive().max(1_000_000))
    .min(1)
    .max(20)
    .default([100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 200, 100]),
});

const payroll = z.object({
  /** How long a pay period is; the next run is offered from the last one's end. */
  cycle: z.enum(["1", "2", "3", "4", "month"]).default("month"),
  /** Up to two rules; for each person the one that pays more counts. */
  overtime: z
    .array(
      z.object({
        per: z.enum(["day", "week", "two_weeks"]),
        hours: z.number().int().min(1).max(336),
        percent: z.number().int().min(100).max(500),
      }),
    )
    .max(2)
    .default([]),
  productOn: z.enum(["price", "profit"]).default("price"),
  /** Commission on the listed price, ignoring discounts. */
  originalPrice: z.boolean().default(false),
});

const hex = z.string().regex(/^#[0-9a-f]{6}$/iu);
const book = z.object({
  /** What fills a tile: the first of these that has a colour for the appointment. */
  fill: z.array(z.enum(TILE_FILLS)).max(TILE_FILLS.length).default(["service", "category"]),
  /** The stripe down a tile's left side. */
  typeColors: z.record(z.string().max(80), hex).default({}),
  confirmationColors: z.partialRecord(z.enum(CONFIRMATIONS), hex).default({}),
  /** Charge what this client paid last time: never, when staff say so, or always. */
  previousPrice: z.enum(["off", "ask", "on"]).default("off"),
});

/** An address a client's phone can open. Nothing but https: these go out in messages. */
const https = z.string().trim().regex(/^https:\/\/[^\s/]+(?:\/[^\s]*)?$/iu).max(300).transform((url) => url.replace(/\/+$/u, ""));
const optional = (max: number) => z.string().trim().max(max).nullable().default(null).transform((v) => v || null);
const nested = <T extends z.ZodObject>(schema: T) => schema.default(schema.parse({}) as never);

/** Words left null are the catalogue's own, in the clinic's language. */
const words = { subject: optional(200), body: optional(5000) };
const notice = z.object({ email: z.boolean().default(false), whatsapp: z.boolean().default(false), staff: z.boolean().default(false), ...words });
const messages = z.object({
  /** The hours messages may go out, in minutes after midnight. */
  from: whole(0, 1380, 480),
  to: whole(60, 1440, 1200),
  /** Days ahead a reminder goes; a second one makes two reminders. */
  reminderDays: z.array(z.number().int().min(1).max(7)).min(1).max(2).default([1]),
  // On from the start, by WhatsApp only: it fills a list for the desk, and sends nothing by itself.
  reminder: nested(z.object({ ...notice.shape, whatsapp: z.boolean().default(true) })),
  scheduled: nested(notice),
  changed: nested(notice),
  cancelled: nested(notice),
  accepted: nested(notice),
  rejected: nested(notice),
  form: nested(notice),
});

const reviews = z.object({
  enabled: z.boolean().default(false),
  email: z.boolean().default(true),
  whatsapp: z.boolean().default(true),
  afterDays: whole(0, 90, 30),
  /** Nobody is asked twice within this many days. */
  everyDays: whole(1, 730, 90),
  googleUrl: https.nullable().default(null),
  /** From how many stars the Google link is shown. 1 shows it to everybody. */
  googleFrom: whole(1, 5, 4),
  ...words,
});

const email = z.string().trim().toLowerCase().regex(/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/u).max(200);
/** Everything the outside sees: the booking page, client accounts, the website. */
const site = z.object({
  /** Where clients open the pages, once the owner has published them. Links in messages need it. */
  address: https.nullable().default(null),
  /** Where staff open the app, for the links in their own emails. */
  staffAddress: https.nullable().default(null),
  color: hex.default("#b3dcef"),
  welcome: optional(500),
  /** Asked for before anything is shown. */
  password: optional(60),
  askAddress: z.boolean().default(false),
  requireEmail: z.boolean().default(false),
  accounts: z.boolean().default(false),
  mayReschedule: z.boolean().default(false),
  mayCancel: z.boolean().default(false),
  /** Hours before the visit after which only the clinic can change it. */
  changeHours: whole(0, 336, 24),
  notifyEmployee: z.boolean().default(false),
  notifyTo: z.array(email).max(10).default([]),
  approveByEmail: z.boolean().default(false),
  /** Who is listed first: the clinic's own order, or by name. */
  employeeOrder: z.enum(["site", "name"]).default("site"),
  showPhotos: z.boolean().default(true),
  /** How to pay a deposit or a gift card: a bank account, a QRIS name. Nothing is charged on the page. */
  payWords: optional(1000),
  /** Where a video consultation is held; a private room is made there for each one. */
  videoBase: https.nullable().default("https://meet.jit.si"),
  analyticsId: z.string().trim().regex(/^G-[A-Z0-9]{4,16}$/u).nullable().default(null),
});

const hours = z.partialRecord(
  z.enum(["1", "2", "3", "4", "5", "6", "7"]),
  z.object({ start: z.number().int().min(0).max(1439), end: z.number().int().min(1).max(1440) }).refine((h) => h.end > h.start),
);
/** The clinic's one-page website. */
const website = z.object({
  published: z.boolean().default(false),
  headline: optional(120),
  about: optional(3000),
  seoTitle: optional(70),
  seoDescription: optional(160),
  font: z.enum(["modern", "classic", "rounded"]).default("modern"),
  booking: z.boolean().default(true),
  services: z.boolean().default(true),
  /** Up to four; none picked shows the first four that can be booked. */
  serviceIds: z.array(z.uuid()).max(4).default([]),
  team: z.boolean().default(true),
  gallery: z.boolean().default(true),
  /** Only what its writer said may be shown, and somebody here chose. */
  reviews: z.boolean().default(false),
  contact: z.boolean().default(true),
  hours: hours.default({}),
  mapUrl: https.nullable().default(null),
  instagram: z.string().trim().regex(/^@?[\w.]{1,30}$/u).nullable().default(null).transform((v) => v?.replace("@", "") ?? null),
});

const onlineGifts = z
  .object({
    enabled: z.boolean().default(false),
    headline: optional(120),
    color: hex.default("#b3dcef"),
    amounts: z.array(z.number().int().min(1000).max(100_000_000)).max(5).default([250_000, 500_000, 1_000_000]),
    custom: z.boolean().default(true),
    min: whole(1000, 100_000_000, 100_000),
    max: whole(1000, 100_000_000, 5_000_000),
    /** 0 never runs out. */
    expiryDays: whole(0, 3650, 365),
    policy: optional(2000),
  });

/** The tablet at the front desk. */
const kiosk = z.object({
  dark: z.boolean().default(false),
  color: hex.default("#b3dcef"),
  welcome: optional(200),
  chooseEmployee: z.boolean().default(true),
  photos: z.boolean().default(true),
  /** Where someone without an appointment goes. */
  walkIns: z.enum(["book", "waitlist", "off"]).default("waitlist"),
  email: z.enum(["no", "ask", "require"]).default("ask"),
  /** Null is every category with something to book. */
  categoryIds: z.array(z.uuid()).max(100).nullable().default(null),
  descriptions: z.boolean().default(true),
  prices: z.boolean().default(true),
});

/** What a day should come to. Null is no goal; shares are whole percentages. */
const amount = whole(1, 100_000_000_000, 1).nullable().default(null);
const percent = whole(1, 100, 1).nullable().default(null);
const goals = z.object({
  sales: amount, services: amount, products: amount,
  tickets: amount, newClients: amount,
  productivity: percent, prebooked: percent, retention: percent, newRetention: percent,
  averageService: amount, retailPerTicket: amount, retailPerServiceTicket: amount, retailPerRetailTicket: amount,
});
export type ClinicGoals = z.infer<typeof goals>;

/** Which icons stand in the top bar, in order. Null is the usual ones; the rest are under More. */
const navigation = z.object({ bar: z.array(z.string().max(40)).min(1).max(10).nullable().default(null) });

const receipt = z.object({
  logo: z.boolean().default(true),
  /** Printed under the total. */
  note: optional(500),
});

/** Off, nobody clocks in by button: hours come from the attendance app, or a manager types them. */
const timeClock = z.object({ button: z.boolean().default(true) });

const sections = { timeClock, book, loyalty, giftCards, payments, tickets, drawer, payroll, messages, reviews, site, website, onlineGifts, kiosk, goals, navigation, receipt };
export const optionsSchema = z.object({
  timeClock: section(timeClock),
  book: section(book),
  tickets: section(tickets),
  loyalty: section(loyalty),
  giftCards: section(giftCards),
  payments: section(payments),
  drawer: section(drawer),
  payroll: section(payroll),
  messages: section(messages),
  reviews: section(reviews),
  site: section(site),
  website: section(website),
  onlineGifts: section(onlineGifts),
  kiosk: section(kiosk),
  goals: section(goals),
  navigation: section(navigation),
  receipt: section(receipt),
});
export type ClinicOptions = z.infer<typeof optionsSchema>;
export type OptionSection = keyof typeof sections;

export function readOptions(stored: unknown): ClinicOptions {
  const parsed = optionsSchema.safeParse(stored ?? {});
  return parsed.success ? parsed.data : optionsSchema.parse({});
}

export async function loadOptions(tx: Database, branchId: string): Promise<ClinicOptions> {
  return readOptions((await loadSettings(tx, branchId)).options);
}

/** Saves one section. Anything it does not know is refused, not stored. */
export async function saveOptions(tx: Database, name: OptionSection, value: unknown, actorId: string, branchId: string) {
  const parsed = sections[name]?.safeParse(value);
  if (!parsed?.success) throw new ClinicError("invalid_setting");
  const mine = eq(clinicSettings.branchId, (await loadSettings(tx, branchId)).branchId);
  const [row] = await tx.select({ options: clinicSettings.options }).from(clinicSettings).where(mine).for("update");
  await tx
    .update(clinicSettings)
    .set({ options: { ...row.options, [name]: parsed.data }, updatedBy: actorId, updatedAt: new Date() })
    .where(mine);
  return parsed.data;
}
