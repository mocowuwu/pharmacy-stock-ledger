import { clockIn } from "@/lib/attendance/schedule";

type Span = { start: Date; end: Date | null };

const MINUTE = 60_000;

/**
 * A day on one line: the planned shift as a quiet band, the time actually
 * worked over it, and in colour whatever differs -- the minutes someone was
 * late, the part of a shift nobody turned up for, time before or after the
 * shift. Late, missing and overtime read off the bar before any number does.
 *
 * Pure: everything is computed from the instants it is given, so it renders
 * on the server and on paper. `label` is what a screen reader hears instead.
 */
export function ShiftTimeline({
  shift,
  spans,
  now,
  timezone,
  graceMinutes,
  label,
  showTimes = true,
  range,
}: {
  shift: { start: Date; end: Date } | null;
  spans: readonly Span[];
  now: Date;
  timezone: string;
  graceMinutes: number;
  label: string;
  showTimes?: boolean;
  /** A shared span of time, so rows on one list line up; else the bar fits this day. */
  range?: readonly [number, number];
}) {
  const ends = spans.map((s) => s.end ?? now);
  const points = [
    ...(shift ? [shift.start.getTime(), shift.end.getTime()] : []),
    ...spans.map((s) => s.start.getTime()),
    ...ends.map((e) => e.getTime()),
  ];
  if (points.length === 0) return null;

  const lo = range ? range[0] : Math.min(...points) - 20 * MINUTE;
  const hi = range ? range[1] : Math.max(...points) + 20 * MINUTE;
  const pct = (t: number) => Math.min(100, Math.max(0, ((t - lo) / (hi - lo)) * 100));
  const band = (from: number, to: number) => ({ left: `${pct(from)}%`, width: `${Math.max(0.8, pct(to) - pct(from))}%` });

  const first = spans[0]?.start.getTime();
  const late =
    shift && first !== undefined && first > shift.start.getTime() + graceMinutes * MINUTE
      ? [shift.start.getTime(), Math.min(first, shift.end.getTime())]
      : null;
  const missing =
    shift && spans.length === 0 && now.getTime() > shift.start.getTime()
      ? [shift.start.getTime(), Math.min(now.getTime(), shift.end.getTime())]
      : null;
  const showNow = now.getTime() > lo && now.getTime() < hi && spans.some((s) => s.end === null);

  /** Pieces of a span that fall outside the shift: overtime, or an early start. */
  const outside = (from: number, to: number): Array<[number, number]> => {
    if (!shift) return [[from, to]];
    const pieces: Array<[number, number]> = [];
    if (from < shift.start.getTime()) pieces.push([from, Math.min(to, shift.start.getTime())]);
    if (to > shift.end.getTime()) pieces.push([Math.max(from, shift.end.getTime()), to]);
    return pieces;
  };

  return (
    <div className="w-full min-w-0" role="img" aria-label={label}>
      <div className="relative h-2.5 rounded-full bg-surface-2">
        {shift && (
          <span
            className="absolute inset-y-0 rounded-full bg-mark-quiet"
            style={band(shift.start.getTime(), shift.end.getTime())}
          />
        )}
        {missing && (
          <span className="absolute inset-y-0 rounded-full bg-critical/70" style={band(missing[0], missing[1])} />
        )}
        {late && <span className="absolute inset-y-0 rounded-full bg-warning/80" style={band(late[0], late[1])} />}
        {spans.map((s, i) => {
          const from = s.start.getTime();
          const to = (s.end ?? now).getTime();
          return (
            <span key={i}>
              <span className="absolute inset-y-0 rounded-full bg-accent" style={band(from, to)} />
              {outside(from, to).map(([a, b], j) => (
                <span key={j} className="absolute inset-y-0 rounded-full bg-notice" style={band(a, b)} />
              ))}
            </span>
          );
        })}
        {showNow && (
          <span
            className="absolute -top-1 -bottom-1 w-0.5 rounded-full bg-foreground"
            style={{ left: `${pct(now.getTime())}%` }}
          />
        )}
      </div>
      {showTimes && shift && (
        <div className="relative mt-1 h-4 text-[11px] leading-4 text-faint tabular">
          <span className="absolute -translate-x-1/2" style={{ left: `${Math.max(6, pct(shift.start.getTime()))}%` }}>
            {clockIn(shift.start, timezone)}
          </span>
          <span className="absolute -translate-x-1/2" style={{ left: `${Math.min(94, pct(shift.end.getTime()))}%` }}>
            {clockIn(shift.end, timezone)}
          </span>
        </div>
      )}
    </div>
  );
}

/** What the colours on the bar mean, once per screen rather than per row. */
export function TimelineLegend({
  labels,
}: {
  labels: { shift: string; worked: string; late: string; missing: string; outside: string };
}) {
  const items = [
    ["bg-mark-quiet", labels.shift],
    ["bg-accent", labels.worked],
    ["bg-warning/80", labels.late],
    ["bg-critical/70", labels.missing],
    ["bg-notice", labels.outside],
  ] as const;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {items.map(([tone, text]) => (
        <li key={text} className="flex items-center gap-1.5">
          <span className={`inline-block h-2 w-4 rounded-full ${tone}`} aria-hidden />
          {text}
        </li>
      ))}
    </ul>
  );
}

/**
 * The span of time a list of days needs, padded and widened to whole hours,
 * so every row on it shares one scale.
 */
export function sharedRange(
  rows: ReadonlyArray<{ shift: { start: Date; end: Date } | null; spans: ReadonlyArray<{ start: Date; end: Date | null }> }>,
  now: Date,
): [number, number] | undefined {
  const points = rows.flatMap((r) => [
    ...(r.shift ? [r.shift.start.getTime(), r.shift.end.getTime()] : []),
    ...r.spans.flatMap((s) => [s.start.getTime(), (s.end ?? now).getTime()]),
  ]);
  if (points.length === 0) return undefined;
  const HOUR = 60 * MINUTE;
  return [Math.floor((Math.min(...points) - 15 * MINUTE) / HOUR) * HOUR, Math.ceil((Math.max(...points) + 15 * MINUTE) / HOUR) * HOUR];
}

/** Hour marks over a shared range, every two hours (every three on a long range). */
export function TimeAxis({ range, timezone }: { range: readonly [number, number]; timezone: string }) {
  const HOUR = 60 * MINUTE;
  const hours = (range[1] - range[0]) / HOUR;
  const every = hours > 14 ? 3 : 2;
  const ticks: number[] = [];
  for (let t = range[0]; t <= range[1]; t += HOUR) {
    const h = Number(clockIn(new Date(t), timezone).slice(0, 2));
    if (h % every === 0) ticks.push(t);
  }
  return (
    <div className="relative h-4 text-[11px] leading-4 text-faint tabular" aria-hidden>
      {ticks.map((t) => (
        <span
          key={t}
          className="absolute -translate-x-1/2"
          style={{ left: `${((t - range[0]) / (range[1] - range[0])) * 100}%` }}
        >
          {clockIn(new Date(t), timezone)}
        </span>
      ))}
    </div>
  );
}
