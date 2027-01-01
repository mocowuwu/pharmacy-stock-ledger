import { getDb } from "@/db";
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

/** Neither timer holds the process open, so stopping the server still stops it. */
export function startClinicClock() {
  setTimeout(clinicRound, FIRST_MS).unref();
  setInterval(clinicRound, EVERY_MS).unref();
}
