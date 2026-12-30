import type { BookingIssue } from "./scheduling";

/**
 * A refusal the screen can explain: `code` renders through `errors.<code>`.
 * `issues` travels with a booking that broke a scheduling rule, so staff see
 * which rule, for whom, and whether they may book it anyway.
 */
export class ClinicError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: Record<string, string | number>,
    readonly issues?: BookingIssue[],
  ) {
    super(code);
    this.name = "ClinicError";
  }
}
