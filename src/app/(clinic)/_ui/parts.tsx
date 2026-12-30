"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Alert } from "@/components/ui";
import type { Failure } from "../clinic/result";
import { Icon } from "./icons";
import { shortDay } from "./time";

/** Buttons the way the clinic draws them: blue pills, and blue outlines. */
const base =
  "inline-flex min-h-11 items-center justify-center gap-2 text-sm font-semibold whitespace-nowrap transition-[filter,background-color] disabled:pointer-events-none disabled:opacity-50 sm:min-h-10";
export const pill = `${base} rounded-full bg-accent px-5 text-accent-contrast hover:brightness-110`;
export const outline = `${base} rounded-md border border-accent bg-surface px-4 text-accent hover:bg-accent-soft`;
export const plain = `${base} rounded-md px-3 text-accent hover:bg-accent-soft`;
export const danger = `${base} rounded-md border border-critical/50 bg-surface px-4 text-critical hover:bg-critical-soft`;
export const iconButton =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-accent-soft hover:text-accent disabled:opacity-40 sm:h-9 sm:w-9";

/** The strip under the menu: what screen this is, and its tabs. */
export function TitleBar({
  title, tabs, actions,
}: {
  title: ReactNode;
  tabs?: Array<{ href: string; label: string; badge?: number }>;
  actions?: ReactNode;
}) {
  const path = usePathname();
  return (
    <div className="border-b border-rule bg-surface print:hidden">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 sm:px-6">
        <h1 className="py-3 text-lg font-semibold tracking-tight">{title}</h1>
        {actions && <div className="ml-auto flex items-center gap-2 py-1.5 md:order-3 md:ml-0">{actions}</div>}
        {tabs && (
          <nav className="-mx-4 flex w-[calc(100%+2rem)] overflow-x-auto px-2 md:mx-0 md:ml-auto md:w-auto md:px-0">
            {tabs.map((tab) => {
              const active = path === tab.href;
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-12 items-center gap-1.5 border-b-2 px-4 text-sm whitespace-nowrap ${
                    active ? "border-accent font-semibold text-accent" : "border-transparent text-muted hover:text-foreground"
                  }`}
                >
                  {tab.label}
                  {tab.badge ? (
                    <span className="tabular rounded-full bg-accent px-1.5 text-xs font-semibold text-accent-contrast">{tab.badge}</span>
                  ) : null}
                </Link>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}

/**
 * A dialog on the browser's own `<dialog>`: focus is trapped, Escape closes it,
 * and the page behind is inert, without a library. Full screen on a phone.
 */
export function Dialog({
  title, onClose, children, footer, wide = false, headerAction,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  headerAction?: ReactNode;
}) {
  const t = useTranslations();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Straight into the first field, except where that would raise a keyboard
    // over half the form.
    const fine = window.matchMedia("(pointer: fine)").matches;
    const field = fine ? dialog?.querySelector<HTMLElement>("[data-body] :is(input, select, textarea)") : null;
    (field ?? dialog)?.focus();
    // Closing on unmount hands focus back to whatever opened it.
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className={`m-0 h-dvh max-h-none outline-none w-full max-w-none bg-surface p-0 text-foreground backdrop:bg-black/45 sm:m-auto sm:h-fit sm:max-h-[92dvh] sm:rounded-lg sm:shadow-[var(--shadow-pop)] ${
        wide ? "sm:max-w-3xl" : "sm:max-w-lg"
      }`}
    >
      <div className="flex h-full max-h-[inherit] flex-col">
        <header className="flex shrink-0 items-center gap-2 bg-navy py-1.5 pr-2 pl-5 text-white">
          <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h2>
          {headerAction}
          <button
            type="button" onClick={onClose} aria-label={t("clinic.close")}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/15"
          >
            <Icon name="close" />
          </button>
        </header>
        <div data-body className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">{children}</div>
        {footer && (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-rule bg-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  );
}

export function Avatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  const initials = name.split(/\s+/u).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full border-2 border-accent font-semibold text-accent ${
        size === "lg" ? "h-14 w-14 text-lg" : "h-10 w-10 text-sm"
      }`}
    >
      {initials || "?"}
    </span>
  );
}

/** A refusal, in words, with the scheduling rules it names. */
export function Refusal({ failure }: { failure: Failure | null }) {
  const t = useTranslations();
  if (!failure) return null;
  return (
    <Alert tone={failure.code === "booking_warnings" || failure.code === "consumables_short" ? "warning" : "critical"}>
      <span className="font-medium">{t(failure.error, failure.detail)}</span>
      {failure.issues && failure.issues.length > 0 && <Issues issues={failure.issues} />}
    </Alert>
  );
}

function Issues({ issues }: { issues: NonNullable<Failure["issues"]> }) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <ul className="mt-1.5 list-disc pl-5">
      {issues.slice(0, 12).map((issue) => (
        <li key={`${issue.rule}-${issue.day}-${issue.subject}`}>
          {t(`clinic.rule.${issue.rule}`, { subject: issue.subject, day: shortDay(issue.day, locale) })}
        </li>
      ))}
    </ul>
  );
}

/** White panel on the grey page, square-shouldered like the rest of the clinic. */
export function Panel({ title, actions, children, className = "" }: {
  title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`rounded-lg border border-rule bg-surface shadow-[var(--shadow-card)] ${className}`}>
      {(title || actions) && (
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-rule px-4 py-2">
          <h2 className="font-semibold">{title}</h2>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatusTag({ status }: { status: string }) {
  const t = useTranslations();
  const tone: Record<string, string> = {
    requested: "bg-warning-soft text-warning-ink",
    scheduled: "bg-accent-soft text-accent",
    checked_in: "bg-notice-soft text-notice",
    closed: "bg-surface-2 text-foreground",
    no_show: "bg-critical-soft text-critical",
    voided: "bg-critical-soft text-critical",
  };
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${tone[status] ?? "bg-surface-2 text-muted"}`}>
      {t(`clinic.status.${status}`)}
    </span>
  );
}
