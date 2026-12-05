import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can, type Grant } from "@/lib/auth/permissions";
import { Chip } from "@/components/ui";
import type { PersonStatus } from "@/lib/attendance/board";
import { formatMinutes } from "@/lib/attendance/summary";

/**
 * The attendance screens' own tabs. One menu entry opens the board; the rest
 * are a tap away and only shown to whoever may use them.
 */
export async function AttendanceNav({
  grant,
  current,
  waiting,
}: {
  grant: Grant;
  current: "board" | "review" | "report" | "clinics" | "people";
  waiting?: number;
}) {
  const t = await getTranslations("attendance.nav");
  const tabs = [
    { key: "board", href: "/attendance", show: true },
    { key: "review", href: "/attendance/review", show: can(grant, "attendance.approve") },
    { key: "report", href: "/attendance/report", show: true },
    { key: "people", href: "/attendance/people", show: true },
    { key: "clinics", href: "/attendance/clinics", show: true },
  ] as const;
  return (
    <nav aria-label={t("label")} className="mb-6 flex gap-1.5 overflow-x-auto pb-1 print:hidden">
      {tabs
        .filter((tab) => tab.show)
        .map((tab) => (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={tab.key === current ? "page" : undefined}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors ${
              tab.key === current
                ? "bg-accent text-accent-contrast"
                : "border border-rule bg-surface text-muted hover:text-accent"
            }`}
          >
            {t(tab.key)}
            {tab.key === "review" && waiting ? (
              <span className="tabular rounded-full bg-critical px-1.5 text-xs text-white">{waiting}</span>
            ) : null}
          </Link>
        ))}
    </nav>
  );
}

const STATUS_TONE: Record<PersonStatus, "neutral" | "accent" | "critical" | "warning" | "notice"> = {
  in: "accent",
  out: "neutral",
  not_yet: "neutral",
  missing: "critical",
  absent: "critical",
  off: "neutral",
};

export async function StatusChip({ status }: { status: PersonStatus }) {
  const t = await getTranslations("attendance.status");
  return <Chip tone={STATUS_TONE[status]}>{t(status)}</Chip>;
}

/** Hours and minutes, `7:45`, with the unit spoken for screen readers. */
export async function Hours({ minutes }: { minutes: number }) {
  const t = await getTranslations("attendance");
  return (
    <span className="tabular" title={t("hoursTitle", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })}>
      {formatMinutes(minutes)}
    </span>
  );
}
