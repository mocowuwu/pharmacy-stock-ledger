import type { ReactNode } from "react";

/**
 * Fields the way the clinic draws them: a thin dark outline with small corners
 * and a small grey label above. Not the pharmacy's `components/ui`, whose
 * fields are taller and rounder. Under a finger they stay 16px, or an iPhone
 * zooms the page on focus.
 */
export const inputBase =
  "min-h-11 rounded border border-field bg-surface px-2.5 py-1.5 text-base outline-none pointer-fine:min-h-9 pointer-fine:text-sm " +
  "placeholder:text-faint focus:border-accent focus:ring-1 focus:ring-accent disabled:border-line disabled:text-faint aria-[invalid=true]:border-critical";
export const inputClass = `w-full ${inputBase}`;

/** Search and filters sit on grey, without an outline. */
export const filled =
  "min-h-11 rounded-sm border border-transparent bg-fill px-3 py-1.5 text-base outline-none pointer-fine:min-h-9 pointer-fine:text-sm placeholder:text-muted focus:border-accent";

export function Field({ label, hint, error, required, children }: {
  label: ReactNode; hint?: ReactNode; error?: string | null; required?: boolean; children: ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className={`text-xs ${error ? "text-critical" : "text-muted"}`}>{label}{required && <span className="text-critical">*</span>}</span>
      {children}
      {hint && !error && <span className="text-xs text-faint">{hint}</span>}
      {error && <span className="text-xs text-critical">{error}</span>}
    </label>
  );
}

export function Alert({ tone = "critical", className = "", children }: {
  tone?: "critical" | "warning" | "notice"; className?: string; children: ReactNode;
}) {
  const tones = { critical: "bg-critical-soft text-critical", warning: "bg-warning-soft text-warning-ink", notice: "bg-fill text-foreground" } as const;
  return <div role="alert" className={`rounded-sm px-3 py-2 text-sm ${tones[tone]} ${className}`}>{children}</div>;
}
