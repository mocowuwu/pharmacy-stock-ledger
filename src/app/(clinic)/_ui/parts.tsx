"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Alert } from "@/app/(clinic)/_ui/form";
import type { Failure } from "../clinic/result";
import { Icon } from "./icons";
import { useRecalled } from "./remembered";
import { shortDay } from "./time";
import { going, leave } from "./trail";

export type Tab = { href: string; label: string; badge?: number; current?: boolean };

/** Tabs along the top right of a page. `current` for tabs that share a path and differ in their query. */
function Tabs({ tabs }: { tabs: Tab[] }) {
  const path = usePathname();
  const recalled = useRecalled();
  const now = useRef<HTMLAnchorElement>(null);
  const at = tabs.find((tab) => tab.current ?? path === tab.href)?.href;
  // On a phone the row scrolls sideways: the tab somebody is on is never the one out of sight.
  useEffect(() => { now.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [at]);
  return (
    <nav className="-mx-4 flex w-[calc(100%+2rem)] overflow-x-auto px-1 [scrollbar-width:none] md:mx-0 md:ml-auto md:w-auto md:self-stretch md:px-0">
      {tabs.map((tab) => {
        const active = tab.href === at;
        return (
          <Link prefetch={false}
            key={tab.href} href={recalled(tab.href)} ref={active ? now : undefined} aria-current={active ? "page" : undefined}
            className={`flex min-h-11 min-w-20 shrink-0 items-center justify-center gap-1.5 border-b-2 px-3.5 text-sm whitespace-nowrap ${
              active ? "border-accent text-accent" : "border-transparent text-muted hover:text-foreground"
            }`}
          >
            {tab.label}
            {tab.badge ? <span className="tabular rounded-full bg-accent px-1.5 text-xs font-medium text-accent-contrast">{tab.badge}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** The grey strip under the title: what starts something new at the left, then search and filters, then the rest. */
export function Strip({ children, end }: { children?: ReactNode; end?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-rule bg-strip px-4 py-2 sm:px-6 print:hidden">
      {children}
      {end && <div className="ml-auto flex items-center gap-2 max-sm:w-full max-sm:[&>*:not(button)]:min-w-0 max-sm:[&>*:not(button)]:flex-1 sm:flex-wrap">{end}</div>}
    </div>
  );
}

/** A module's first page: its name at the left, its tabs at the right, and what can be done with it in the strip below. */
export function TitleBar({ title, tabs, actions, children }: {
  title: ReactNode; tabs?: Tab[]; actions?: ReactNode; children?: ReactNode;
}) {
  return (
    <>
      <div className="border-b border-rule bg-surface print:hidden">
        <div className="flex flex-wrap items-center gap-x-6 px-4 sm:px-6">
          <h1 className="py-2 text-xl">{title}</h1>
          {tabs && <Tabs tabs={tabs} />}
        </div>
      </div>
      {(children || actions) && <Strip end={actions}>{children}</Strip>}
    </>
  );
}

/** Back to wherever this record was opened from. */
export function CloseRecord({ to, record, back = false, className = "" }: { to: string; record?: string; back?: boolean; className?: string }) {
  const t = useTranslations();
  const router = useRouter();
  const path = usePathname();
  return (
    <button
      type="button" aria-label={t("clinic.close")}
      onClick={() => { const at = leave(record ?? path, to); going(at); router.push(at); }}
      className={`inline-flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-foreground ${className}`}
    >
      <Icon name={back ? "left" : "close"} size={22} />
    </button>
  );
}

/**
 * The head of one record -- a client, an employee, a gift card, something being
 * created: an X that closes it, what is being done in small letters over its
 * name, and its tabs. The name stands over the column of cards below it.
 */
export function RecordBar({ over, title, tabs, close, record, back = false, children }: {
  over?: ReactNode; title: ReactNode; tabs?: Tab[];
  /** Where the X goes when nothing led here. */
  close: string;
  /** The record's own address, when this page is deeper than that. */
  record?: string;
  back?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="border-b border-rule bg-surface print:hidden">
      <div className="relative flex flex-wrap items-center gap-x-6 pr-4 pl-14 sm:pr-6 xl:pl-[max(3.5rem,calc((100%-52rem)/2+1.25rem))]">
        <CloseRecord to={close} record={record} back={back} className="absolute top-0.5 left-2" />
        <div className="flex min-h-12 min-w-0 flex-col justify-center">
          {over && <p className="text-xs leading-tight text-muted">{over}</p>}
          <h1 className="truncate text-lg leading-snug">{title}</h1>
        </div>
        {children}
        {tabs && <Tabs tabs={tabs} />}
      </div>
    </div>
  );
}

/**
 * A dialog on the browser's own `<dialog>`: focus is trapped, Escape closes it,
 * and the page behind is inert, without a library. Full screen on a phone.
 * `wide` is the appointment window, with its dark bar and its button up there.
 */
export function Dialog({
  title, onClose, children, footer, wide = false, headerAction, tabs, at,
}: {
  title: ReactNode;
  onClose: () => void;
  /** Stands where the title would, for a small window with two sides. */
  tabs?: ReactNode;
  /** Where it was asked for: the window opens beside that point, not in the middle. */
  at?: { x: number; y: number } | null;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  headerAction?: ReactNode;
}) {
  const t = useTranslations();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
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
  const name = useId();
  const small = at != null && !wide;
  const [x, y] = [at?.x ?? 0, at?.y ?? 0];
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const place = () => {
      const free = small && window.innerWidth >= 640;
      const { width, height } = dialog.getBoundingClientRect();
      // Its lists hang over its edge while it fits; once it does not, it scrolls instead.
      dialog.dataset.tall = String(height > window.innerHeight * 0.94 - 2);
      const left = x + 12 + width < window.innerWidth - 8 ? x + 12 : x - width - 12;
      dialog.style.margin = free ? "0" : "";
      dialog.style.left = free ? `${Math.max(8, left)}px` : "";
      dialog.style.top = free ? `${Math.max(8, Math.min(y - 40, window.innerHeight - height - 8))}px` : "";
    };
    place();
    // What is typed can make it taller, and it must not grow off the screen.
    const watch = new ResizeObserver(place);
    watch.observe(dialog);
    window.addEventListener("resize", place);
    return () => { watch.disconnect(); window.removeEventListener("resize", place); };
  }, [small, x, y]);
  const close = (
    <button
      type="button" onClick={onClose} aria-label={t("clinic.close")}
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${wide ? "hover:bg-white/15" : "text-muted hover:bg-surface-2"}`}
    >
      <Icon name="close" />
    </button>
  );
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-labelledby={name}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // Opened from inside a table, it must not take on the cell's alignment.
      className={`m-0 h-dvh max-h-none outline-none w-full max-w-none bg-surface p-0 text-left whitespace-normal text-foreground backdrop:bg-black/50 sm:m-auto sm:h-fit sm:max-h-[94dvh] sm:rounded-sm sm:shadow-[var(--shadow-pop)] ${
        wide ? "sm:max-w-3xl" : small ? "backdrop:bg-black/40 sm:max-w-[22rem] sm:overflow-visible" : "sm:max-w-lg"
      }`}
    >
      <div className="flex h-full max-h-[inherit] flex-col">
        {wide ? (
          <header className="flex shrink-0 items-center gap-2 bg-navy py-1 pr-3 pl-1.5 text-white">
            {close}
            <h2 id={name} className="min-w-0 flex-1 truncate text-lg">{title}</h2>
            {headerAction}
          </header>
        ) : (
          <header className={`flex shrink-0 items-center gap-2 pr-2 pl-5 ${tabs ? "pt-1" : "pt-2.5"}`}>
            <h2 id={name} className={tabs ? "sr-only" : "min-w-0 flex-1 truncate text-lg font-medium"}>{title}</h2>
            {tabs && <div className="flex-1">{tabs}</div>}
            {headerAction}
            {close}
          </header>
        )}
        <div data-body className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${wide ? "" : "px-5 pt-2 pb-5"} ${small ? "sm:in-data-[tall=false]:overflow-visible" : ""}`}>{children}</div>
        {footer && (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-rule bg-surface px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  );
}

export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const initials = name.split(/\s+/u).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
  const sizes = { sm: "h-8 w-8 text-xs", md: "h-10 w-10 text-sm", lg: "h-20 w-20 text-2xl" };
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full border border-accent text-accent ${sizes[size]}`}>
      {initials || "?"}
    </span>
  );
}

/** A refusal, in words, with the scheduling rules it names. */
/** Brings itself into view: the button that was pressed is often a long way from here. */
export function Refusal({ failure }: { failure: Failure | null }) {
  const t = useTranslations();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (failure) box.current?.scrollIntoView({ block: "nearest" }); }, [failure]);
  if (!failure) return null;
  return (
    // Clear of the bars that stay on screen: the menu above, Save and the phone's menu below.
    <div ref={box} className="scroll-mt-32 scroll-mb-36 md:scroll-mb-20">
      <Alert tone={failure.code === "booking_warnings" || failure.code === "consumables_short" ? "warning" : "critical"}>
        <span className="font-medium">{t(failure.error, failure.detail)}</span>
        {failure.issues && failure.issues.length > 0 && <Issues issues={failure.issues} />}
      </Alert>
    </div>
  );
}

function Issues({ issues }: { issues: NonNullable<Failure["issues"]> }) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <ul className="mt-1.5 list-disc pl-5">
      {issues.slice(0, 12).map((issue) => (
        <li key={`${issue.rule}-${issue.day}-${issue.subject}`}>
          {issue.elsewhere
            ? t("clinic.rule.elsewhere", { subject: issue.subject, elsewhere: issue.elsewhere, day: shortDay(issue.day, locale) })
            : t(`clinic.rule.${issue.rule}`, { subject: issue.subject, day: shortDay(issue.day, locale) })}
        </li>
      ))}
    </ul>
  );
}

/** What a form ends with: Save under its last card at the right, always in reach. */
export function SaveBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-10 -mx-3 flex flex-wrap items-center justify-end gap-2.5 bg-surface px-3 py-2.5 max-md:border-t max-md:border-rule sm:-mx-1 sm:px-1 md:bottom-0">
      {children}
    </div>
  );
}

/** A card: a thin grey frame with its name inside, the one container the clinic has. */
export function Panel({ title, actions, children, className = "" }: {
  title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`rounded border border-line bg-surface ${className}`}>
      {(title || actions) && (
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 pt-3 pb-1">
          <h2 className="text-lg leading-tight">{title}</h2>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** One word about a row, in the colour of what it means. */
export function Tag({ tone = "neutral", children }: { tone?: "critical" | "warning" | "notice" | "accent" | "neutral"; children: ReactNode }) {
  const tones = {
    critical: "bg-critical-soft text-critical", warning: "bg-warning-soft text-warning-ink", notice: "bg-notice-soft text-notice", accent: "bg-accent-soft text-accent", neutral: "bg-surface-2 text-muted",
  };
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${tones[tone]}`}>{children}</span>;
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
