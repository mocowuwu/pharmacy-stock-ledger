import { getDb } from "@/db";
import { syncCalendars } from "./calendar-sync";
import { runClinicMessages } from "./outbox";

const EVERY_MS = 5 * 60 * 1000;
const FIRST_MS = 60 * 1000;

let running = false;
/** One round at a time; a slow mail server must not pile rounds up. */
export async function clinicRound() {
  if (running) return;
  running = true;
  try {
    await runClinicMessages(await getDb());
  } catch (error) {
    console.error("clinic messages:", error);
  } finally {
    running = false;
  }
}

let syncing: Promise<Awaited<ReturnType<typeof syncCalendars>>> | null = null;
/** One at a time: whoever asks while a round is running gets that round. */
export function calendarRound() {
  syncing ??= getDb().then((db) => syncCalendars(db)).finally(() => { syncing = null; });
  return syncing;
}

/** No timer here holds the process open, so stopping the server still stops it. */
export function startClinicClock() {
  setTimeout(clinicRound, FIRST_MS).unref();
  setInterval(clinicRound, EVERY_MS).unref();
  // The calendars are looked at every minute: a booking should not take five to show.
  setInterval(() => void calendarRound().catch((error) => console.error("clinic calendar:", error)), 60 * 1000).unref();
}
