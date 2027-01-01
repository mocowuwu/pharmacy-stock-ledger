import Link from "next/link";
import type { ReactNode } from "react";
import { TitleBar } from "@/app/(clinic)/_ui/parts";
import { getTranslations } from "next-intl/server";
import { can, type Grant } from "@/lib/auth/permissions";
import { Chip } from "./_ui/pieces";
import type { PersonStatus } from "@/lib/attendance/board";
import { formatMinutes } from "@/lib/attendance/summary";

/**
 * The head of every attendance list: the area's name, its tabs, and a grey
 * strip for what this tab can do. One menu entry opens the board; the rest are
 * a tap away and only shown to whoever may use them.
 */
export async function AttendanceHead({
  grant,
  waiting,
  actions,
  children,
}: {
  grant: Grant;
  waiting?: number;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const t = await getTranslations("attendance");
  const tabs = [
    { key: "board", href: "/clinic/attendance", show: can(grant, "attendance.view") },
    { key: "review", href: "/clinic/attendance/review", show: can(grant, "attendance.approve") },
    { key: "report", href: "/clinic/attendance/hours", show: can(grant, "attendance.view") },
    { key: "clinics", href: "/clinic/attendance/places", show: can(grant, "attendance.view") },
  ];
  return (
    <TitleBar
      title={t("title")}
      actions={actions}
      tabs={tabs.filter((tab) => tab.show).map((tab) => ({ href: tab.href, label: t(`nav.${tab.key}`), badge: tab.key === "review" ? waiting : undefined }))}
    >
      {children}
    </TitleBar>
  );
}

/** Where a list's cards stand, under its head. */
export const body = "mx-auto w-full max-w-6xl p-3 sm:px-5 sm:py-5";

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
    { key: "clinic", href: "/clinic/attendance/places/new", done: done.clinic },
    { key: "people", href: "/clinic/attendance/people/new", done: done.people },
    { key: "invite", href: "/clinic/attendance/places#invite", done: done.invited },
    { key: "approve", href: "/clinic/attendance/review", done: done.approved },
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
