import type { ReactNode } from "react";

/** A few numbers in a row over a list, each under its own name. */
export function Figures({ items }: { items: Array<{ label: string; value: ReactNode; hint?: ReactNode; bad?: boolean }> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-b border-rule px-4 py-4 sm:flex sm:flex-wrap sm:gap-x-10 sm:px-6 print:flex print:px-0">
      {items.map((f) => (
        <div key={f.label} className="min-w-0">
          <dt className="text-xs text-muted">{f.label}</dt>
          <dd className={`tabular text-lg ${f.bad ? "text-critical" : ""}`}>{f.value}</dd>
          {f.hint && <dd className="max-w-52 text-xs text-muted">{f.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}
