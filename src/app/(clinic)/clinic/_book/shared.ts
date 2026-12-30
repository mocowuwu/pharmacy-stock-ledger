import type { Book, BookingChoices, BookTile } from "@/lib/dal/clinic/book";

export type { Book, BookBlock, BookingChoices, BookTile, TicketDetail, WaitlistRow } from "@/lib/dal/clinic/book";

/** What this account may do on the book. The server asks again for each. */
export type BookRights = {
  book: boolean;
  addClient: boolean;
  checkout: boolean;
  price: boolean;
};

/** A moment on the book that was clicked, with whose column it was in. */
export type Slot = { day: string; minute: number; employeeId: string | null };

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

/** Black or white, whichever the clinic's own category colour can carry. */
export function inkOn(hex: string): string {
  const channel = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return light > 0.36 ? "#17141f" : "#ffffff";
}

export type MovingTile = Pick<BookTile, "ticketId" | "clientName" | "service" | "employeeId" | "offset" | "minutes"> & {
  /** Chosen with the Move button, not dragged. Only this shows the banner: it pushes the grid down, and a drag must not have the grid move under it. */
  byTap?: boolean;
};
