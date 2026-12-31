import type { ReactNode } from "react";
import { Tag } from "@/app/(clinic)/_ui/parts";
import { neutral, primary } from "@/app/(clinic)/_ui/styles";

/** The clinic's own parts, under the names the attendance screens ask for them by. */
export { Alert, Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
export { SummaryRow } from "@/components/ui";

export const buttonPrimary = primary;
export const buttonPrimaryLarge = `${primary} w-full`;
export const buttonSecondary = neutral;
export const buttonSecondarySmall = `${neutral} text-xs`;

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded border border-line bg-surface ${className}`}>{children}</div>;
}

export function Chip({ children, tone }: { children: ReactNode; tone?: "neutral" | "accent" | "critical" | "warning" | "notice" }) {
  return <Tag tone={tone}>{children}</Tag>;
}

export function SectionHeading({ children }: { children: ReactNode }) {
  return <h2 className="text-lg leading-tight">{children}</h2>;
}

export function EmptyState({ title, body }: { title: string; body?: string }) {
  return (
    <div className="rounded border border-line bg-surface px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {body && <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">{body}</p>}
    </div>
  );
}

export function Th({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <th scope="col" className={`border-b border-line px-3 py-2.5 text-xs font-medium text-muted ${/\btext-right\b/u.test(className) ? "" : "text-left"} ${className}`}>{children}</th>;
}
