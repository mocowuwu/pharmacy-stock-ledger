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
  current: "board" | "review" | "report" | "clinics";
  waiting?: number;
}) {
  const t = await getTranslations("attendance.nav");
  const tabs = [
    { key: "board", href: "/attendance", show: true },
    { key: "review", href: "/attendance/review", show: can(grant, "attendance.approve") },
    { key: "report", href: "/attendance/report", show: true },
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

/**
 * The four things between nothing and a working attendance system, in order,
 * each ticked off as it happens. Shown until a phone is approved: a screen
 * that opens on emptiness teaches nobody what to do next.
 */
export async function SetupGuide({
  done,
}: {
  done: { clinic: boolean; people: boolean; invited: boolean; approved: boolean };
}) {
  const t = await getTranslations("attendance.setup");
  const steps = [
    { key: "clinic", href: "/attendance/clinics/new", done: done.clinic },
    { key: "people", href: "/attendance/people/new", done: done.people },
    { key: "invite", href: "/attendance/clinics#invite", done: done.invited },
    { key: "approve", href: "/attendance/review", done: done.approved },
  ] as const;
  const next = steps.find((s) => !s.done)?.key;
  return (
    <section aria-labelledby="setup" className="mb-6 rounded-2xl border border-accent/30 bg-accent-soft/50 p-5 sm:p-6">
      <h2 id="setup" className="text-base font-semibold">
        {t("title")}
      </h2>
      <p className="mt-1 text-sm text-muted">{t("body")}</p>
      <ol className="mt-4 grid gap-2 sm:grid-cols-2">
        {steps.map((step, i) => (
          <li key={step.key}>
            <Link
              href={step.href}
              className={`flex h-full min-h-14 items-start gap-3 rounded-xl border p-3.5 transition-colors ${
                step.key === next
                  ? "border-accent bg-surface shadow-[var(--shadow-card)]"
                  : "border-transparent bg-surface/60 hover:border-rule"
              }`}
            >
              <span
                aria-hidden
                className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  step.done ? "bg-accent text-accent-contrast" : step.key === next ? "border-2 border-accent text-accent" : "border border-rule text-faint"
                }`}
              >
                {step.done ? "✓" : i + 1}
              </span>
              <span className="min-w-0">
                <span className={`block text-sm font-medium ${step.done ? "text-muted line-through decoration-faint" : ""}`}>
                  {t(`${step.key}.title`)}
                </span>
                {!step.done && <span className="mt-0.5 block text-xs text-muted">{t(`${step.key}.body`)}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
