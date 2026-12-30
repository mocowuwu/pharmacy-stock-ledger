import type { Book, BookingChoices, BookTile, TicketDetail as StoredTicket } from "@/lib/dal/clinic/book";
import type { sendingState } from "@/lib/dal/clinic/messages";

export type { Book, BookBlock, BookingChoices, BookTile, WaitlistRow } from "@/lib/dal/clinic/book";
/** A visit as its window shows it, with what this clinic can send from here. */
export type TicketDetail = StoredTicket & { sending: Awaited<ReturnType<typeof sendingState>> };

/** What this account may do on the book. The server asks again for each. */
export type BookRights = {
  book: boolean;
  addClient: boolean;
  checkout: boolean;
  price: boolean;
  /** Pharmacy products on a ticket are pharmacy sales. */
  products: boolean;
  records: boolean;
  /** The clinic's own settings, promotions among them. */
  manage: boolean;
};

/** Where on the screen something was pressed, so its window can open beside it. */
export type Spot = { x: number; y: number } | null;
/** The pointer, or the thing itself when a key pressed it. */
export function spotOf(event: { detail: number; clientX: number; clientY: number; currentTarget: Element }): Spot {
  if (event.detail > 0) return { x: event.clientX, y: event.clientY };
  const box = event.currentTarget.getBoundingClientRect();
  return { x: box.left + Math.min(box.width, 240), y: box.top };
}

/** A moment on the book that was clicked, with whose column it was in. */
export type Slot = { day: string; minute: number; employeeId: string | null; resourceId?: string | null };
type ServiceChoice = BookingChoices["services"][number];
/** Some people charge, or take, something of their own for a service. */
export function termsFor(service: ServiceChoice | undefined, employeeId: string | null) {
  const own = service?.terms.find((x) => x.userId === employeeId);
  return { price: own?.price ?? service?.price ?? 0, minutes: own?.minutes ?? service?.minutes ?? 60 };
}
export type BookView = "day" | "week" | "rooms";

export type BookData = { book: Book; choices: BookingChoices; today: string; nowMinute: number };

/**
 * Lays overlapping tiles side by side.
 *
 * Tiles are walked in order of start and each takes the first lane that is
 * free; a cluster of tiles that touch shares one width, so nothing covers
 * anything else.
 */
export function lanes<T extends { start: number; minutes: number }>(
  tiles: readonly T[],
): Array<{ tile: T; lane: number; of: number }> {
  const sorted = [...tiles].sort((a, b) => a.start - b.start || b.minutes - a.minutes);
  const placed: Array<{ tile: T; lane: number; of: number }> = [];
  let cluster: typeof placed = [];
  let ends: number[] = [];
  let clusterEnd = -1;
  const settle = () => {
    for (const p of cluster) p.of = ends.length;
    cluster = [];
    ends = [];
  };
  for (const tile of sorted) {
    if (tile.start >= clusterEnd) settle();
    let lane = ends.findIndex((end) => end <= tile.start);
    if (lane < 0) lane = ends.length;
    ends[lane] = tile.start + tile.minutes;
    clusterEnd = Math.max(clusterEnd, ends[lane]);
    const entry = { tile, lane, of: 1 };
    cluster.push(entry);
    placed.push(entry);
  }
  settle();
  return placed;
}

export { inkOn } from "@/lib/clinic/color";

export type MovingTile = Pick<BookTile, "ticketId" | "clientName" | "service" | "employeeId" | "offset" | "minutes"> & {
  /** Chosen with the Move button, not dragged. Only this shows the banner: it pushes the grid down, and a drag must not have the grid move under it. */
  byTap?: boolean;
};
