/**
 * Runs once when the server starts.
 *
 * The clinic's reminders and campaigns need a clock, and the installer's daily
 * jobs are too coarse for "goes out within the hour", so the server keeps one
 * itself. Only a long-running server has somewhere to keep it: the hosted demo
 * does not, and sends no mail anyway.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.VERCEL) return;
  const { startClinicClock } = await import("@/lib/clinic/clock");
  startClinicClock();
}
