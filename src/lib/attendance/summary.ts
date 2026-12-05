/**
 * What a stretch of work adds up to.
 *
 * One definition, used by the owner's dashboard, the period report, its
 * download and the attendee's own screen, so none of them can disagree.
 *
 * - **Regular time** is the part of the stretch inside the shift. Arriving
 *   early or staying late does not add to it.
 * - **Overtime** is time outside the shift that was asked for with a reason.
 *   It counts once approved; pending and rejected are shown, not counted.
 *   Time outside the shift nobody asked for is "unclaimed" and counts for
 *   nothing.
 * - **Late** is fixed at check-in, against the shift and grace period as they
 *   stood then.
 */

export type OvertimeKind = "early" | "late" | "unscheduled";
export type OvertimeStatus = "pending" | "approved" | "rejected";

export type SessionFacts = {
  checkInAt: Date;
  /** Null while they are still on shift: counted up to `now`. */
  checkOutAt: Date | null;
  plannedStart: Date | null;
  plannedEnd: Date | null;
  lateMinutes: number;
};

export type OvertimeFacts = {
  kind: OvertimeKind;
  status: OvertimeStatus;
  startsAt: Date;
  endsAt: Date | null;
};

export type SessionSummary = {
  open: boolean;
  lateMinutes: number;
  regularMinutes: number;
  /** Left before the shift's end. */
  earlyLeaveMinutes: number;
  overtime: Record<OvertimeStatus | "unclaimed", number>;
  /** Regular time plus approved overtime: what the day is worth. */
  workedMinutes: number;
};

const minutesBetween = (from: Date, to: Date) =>
  Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));

function overlap(aFrom: Date, aTo: Date, bFrom: Date, bTo: Date): number {
  const from = aFrom > bFrom ? aFrom : bFrom;
  const to = aTo < bTo ? aTo : bTo;
  return to > from ? minutesBetween(from, to) : 0;
}

export function summariseSession(
  session: SessionFacts,
  overtime: readonly OvertimeFacts[],
  now: Date,
): SessionSummary {
  const end = session.checkOutAt ?? now;
  const totals = { pending: 0, approved: 0, rejected: 0, unclaimed: 0 };

  // The stretches outside the shift, each either claimed by a request or not.
  const outside: Array<{ kind: OvertimeKind; from: Date; to: Date }> = [];
  let regular = 0;
  let earlyLeave = 0;
  if (session.plannedStart && session.plannedEnd) {
    regular = overlap(session.checkInAt, end, session.plannedStart, session.plannedEnd);
    if (session.checkInAt < session.plannedStart) {
      outside.push({
        kind: "early",
        from: session.checkInAt,
        to: end < session.plannedStart ? end : session.plannedStart,
      });
    }
    if (end > session.plannedEnd) {
      outside.push({
        kind: "late",
        from: session.checkInAt > session.plannedEnd ? session.checkInAt : session.plannedEnd,
        to: end,
      });
    }
    if (session.checkOutAt && session.checkOutAt < session.plannedEnd) {
      earlyLeave = minutesBetween(
        session.checkOutAt > session.plannedStart ? session.checkOutAt : session.plannedStart,
        session.plannedEnd,
      );
    }
  } else {
    outside.push({ kind: "unscheduled", from: session.checkInAt, to: end });
  }

  for (const stretch of outside) {
    const minutes = minutesBetween(stretch.from, stretch.to);
    const claim = overtime.find((o) => o.kind === stretch.kind);
    if (!claim) {
      totals.unclaimed += minutes;
      continue;
    }
    // What was asked for, never more than what was actually worked.
    const claimed = overlap(claim.startsAt, claim.endsAt ?? end, stretch.from, stretch.to);
    totals[claim.status] += claimed;
    totals.unclaimed += minutes - claimed;
  }

  return {
    open: session.checkOutAt === null,
    lateMinutes: session.lateMinutes,
    regularMinutes: regular,
    earlyLeaveMinutes: earlyLeave,
    overtime: totals,
    workedMinutes: regular + totals.approved,
  };
}

/** Adds day summaries up for a period. */
export function addSummaries(parts: readonly SessionSummary[]) {
  const total = {
    sessions: parts.length,
    lateCount: 0,
    lateMinutes: 0,
    regularMinutes: 0,
    earlyLeaveMinutes: 0,
    workedMinutes: 0,
    overtime: { pending: 0, approved: 0, rejected: 0, unclaimed: 0 },
  };
  for (const part of parts) {
    if (part.lateMinutes > 0) total.lateCount += 1;
    total.lateMinutes += part.lateMinutes;
    total.regularMinutes += part.regularMinutes;
    total.earlyLeaveMinutes += part.earlyLeaveMinutes;
    total.workedMinutes += part.workedMinutes;
    for (const key of ["pending", "approved", "rejected", "unclaimed"] as const) {
      total.overtime[key] += part.overtime[key];
    }
  }
  return total;
}

/** 135 -> "2:15". Hours are not capped at 24: a week is a week. */
export function formatMinutes(minutes: number): string {
  const sign = minutes < 0 ? "-" : "";
  const abs = Math.abs(Math.round(minutes));
  return `${sign}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, "0")}`;
}
