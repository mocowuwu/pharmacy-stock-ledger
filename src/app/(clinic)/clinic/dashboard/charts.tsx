/** Dials, columns and measuring rods of the dashboard. Every one of them also says its figure in words beside or under it. */

/** A round end for a scale of five steps, at or above a figure. */
export function niceEnd(most: number, least: number): number {
  const step = Math.max(most, least) / 5;
  const ten = 10 ** Math.floor(Math.log10(step));
  return (([1, 2, 2.5, 5].find((n) => n * ten >= step - 1e-9) ?? 10) * ten) * 5;
}

const spot = (percent: number, r: number) => {
  const angle = ((210 - 2.4 * percent) * Math.PI) / 180;
  return [100 + r * Math.cos(angle), 100 - r * Math.sin(angle)].map((n) => n.toFixed(2)).join(" ");
};
const arc = (from: number, to: number) => `M${spot(from, 80)}A80 80 0 ${(to - from) * 2.4 > 180 ? 1 : 0} 1 ${spot(to, 80)}`;

/**
 * A share as a dial with a needle. The rim turns green where the goal begins;
 * without a goal it is grey all round, since nothing says what is good.
 */
export function Dial({ share, shown, label, goal }: { share: number | null; shown: string; label: string; goal: number | null }) {
  const at = Math.max(0, Math.min(100, (share ?? 0) * 100));
  const bands: Array<[number, number, string]> = goal == null || goal <= 0 || goal >= 100
    ? [[0, 100, "#c4c4c4"]]
    : [[0, goal * 0.25, "#d0604c"], [goal * 0.25, goal * 0.45, "#f0e070"], [goal * 0.45, goal, "#c4c4c4"], [goal, 100, "#93d893"]];
  return (
    <svg viewBox="8 12 184 150" role="img" aria-label={label} className="mx-auto block w-full max-w-60">
      {bands.map(([from, to, color]) => <path key={from} d={arc(from, to)} fill="none" stroke={color} strokeWidth="7" />)}
      {Array.from({ length: 51 }, (_, i) => i * 2).map((n) => <path key={n} d={`M${spot(n, n % 20 === 0 ? 62 : 67)}L${spot(n, 73)}`} stroke="#b5b5b5" strokeWidth={n % 20 === 0 ? 1.2 : 0.6} />)}
      {[0, 20, 40, 60, 80, 100].map((n) => { const [x, y] = spot(n, 52).split(" ").map(Number); return <text key={n} x={x} y={y + 3} textAnchor="middle" fontSize="8" fill="var(--muted)">{n}</text>; })}
      <path d={`M${spot(at, 60)}L100 100`} stroke="#757575" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="100" cy="100" r="6.5" fill="#757575" />
      <text x="100" y="155" textAnchor="middle" fontSize="15" fill="var(--muted)">{shown}</text>
    </svg>
  );
}

type Column = { key: string; label: string; value: number; shown: string; goal: number | null; goalText: string | null };

/** Three amounts as columns on one scale, with a line where each one's goal stands. */
export function Columns({ rows, axis }: { rows: Column[]; axis: (n: number) => string }) {
  const end = niceEnd(Math.max(0, ...rows.map((r) => Math.max(r.value, r.goal ?? 0))), 100_000);
  const height = (n: number) => `${Math.min(100, (Math.max(0, n) / end) * 100)}%`;
  return (
    <div aria-hidden="true" className="flex min-h-56 flex-1 flex-col pt-2">
      <div className="flex flex-1">
        <div className="relative w-16 shrink-0 text-right text-xs text-muted">
          {[0, 1, 2, 3, 4, 5].map((n) => <span key={n} className="absolute right-1.5 translate-y-1/2 whitespace-nowrap" style={{ bottom: `${n * 20}%` }}>{axis((end / 5) * n)}</span>)}
        </div>
        <div className="relative grid flex-1 grid-cols-3 border-r border-b border-l border-[#9e9e9e]">
          {[1, 2, 3, 4, 5].map((n) => <span key={n} className="absolute inset-x-0 border-t border-rule" style={{ bottom: `${n * 20}%` }} />)}
          {rows.map((r) => (
            <div key={r.key} title={[`${r.label}: ${r.shown}`, r.goalText].filter(Boolean).join("\n")} className="group relative flex items-end justify-center border-rule not-first:border-l">
              <div className="w-1/2 max-w-20 rounded-t bg-accent group-hover:brightness-110" style={{ height: height(r.value) }} />
              {r.goal != null && <span className="absolute inset-x-3 h-0.5 bg-[#c8553f]" style={{ bottom: height(r.goal) }} />}
            </div>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-3 pt-1.5 pl-16 text-center text-xs text-muted">{rows.map((r) => <span key={r.key}>{r.label}</span>)}</div>
    </div>
  );
}

/** One figure against its goal on a scale of its own: the bar is the figure, the red line the goal. */
export function Rod({ label, value, shown, goal, goalText, end, axis }: { label: string; value: number; shown: string; goal: number | null; goalText: string | null; end: number; axis: (n: number) => string }) {
  const at = (n: number) => `${Math.min(100, (Math.max(0, n) / end) * 100)}%`;
  return (
    <div>
      <p className="flex justify-between gap-3 text-sm"><span>{label}</span><span className="tabular text-muted">{shown}</span></p>
      {goalText && <p className="sr-only">{goalText}</p>}
      <div aria-hidden="true" title={[`${label}: ${shown}`, goalText].filter(Boolean).join("\n")} className="mt-1.5">
        <div className="relative h-5 border border-[#bdbdbd]">
          {[1, 2, 3, 4].map((n) => <span key={n} className="absolute inset-y-0 border-l border-rule" style={{ left: `${n * 20}%` }} />)}
          <div className="absolute inset-y-1 left-0 rounded-r-sm bg-accent" style={{ width: at(value) }} />
          {goal != null && <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[#c8553f]" style={{ left: at(goal) }} />}
        </div>
        <div className="relative mt-0.5 h-4 text-[0.6875rem] text-muted">
          {[0, 1, 2, 3, 4, 5].map((n) => <span key={n} className={`absolute whitespace-nowrap ${n === 0 ? "" : n === 5 ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: `${n * 20}%` }}>{axis((end / 5) * n)}</span>)}
        </div>
      </div>
    </div>
  );
}
