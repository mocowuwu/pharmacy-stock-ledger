"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef } from "react";
import { addDay } from "@/lib/attendance/schedule";
import { formatDate } from "@/lib/format/date";

/**
 * Which day is on screen, read as words -- "Mon, 07 Dec 2026", never
 * 07/12/2026 -- with a step either side and the calendar behind the date.
 *
 * The native date input is kept, invisibly, for its calendar: it is what
 * every phone already knows how to drive. Tomorrow is never offered.
 */
export function DayStepper({
  day,
  today,
  path,
  keep = {},
  locale,
  labels,
}: {
  day: string;
  today: string;
  /** The page's address; the day goes in `?day=`. */
  path: string;
  /** Anything else the address keeps, such as a clinic filter. */
  keep?: Record<string, string>;
  locale: "id" | "en";
  labels: { previous: string; next: string; today: string; pick: string };
}) {
  const router = useRouter();
  const href = (d: string) => {
    const query = new URLSearchParams(keep);
    if (d !== today) query.set("day", d);
    const text = query.toString();
    return text ? `${path}?${text}` : path;
  };
  const picker = useRef<HTMLInputElement>(null);
  const weekday = new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-GB", { weekday: "short", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
  const isToday = day === today;
  const step = "inline-flex h-11 w-11 items-center justify-center rounded-full text-lg text-muted hover:bg-surface-2 hover:text-accent";

  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <div className="flex items-center rounded-full border border-rule bg-surface shadow-[var(--shadow-card)]">
        <Link href={href(addDay(day, -1))} className={step} aria-label={labels.previous} scroll={false}>
          ‹
        </Link>
        <button
          type="button"
          onClick={() => {
            const input = picker.current;
            if (!input) return;
            try {
              input.showPicker();
            } catch {
              input.focus();
              input.click();
            }
          }}
          className="relative min-h-11 px-2 text-sm font-medium tabular"
          aria-label={labels.pick}
        >
          <span className="text-muted">{weekday}, </span>
          {formatDate(day, locale)}
          <input
            ref={picker}
            type="date"
            tabIndex={-1}
            aria-hidden
            value={day}
            max={today}
            onChange={(e) => e.target.value && router.push(href(e.target.value), { scroll: false })}
            className="pointer-events-none absolute inset-0 opacity-0"
          />
        </button>
        {isToday ? (
          <span className={`${step} opacity-30`} aria-hidden>
            ›
          </span>
        ) : (
          <Link href={href(addDay(day, 1))} className={step} aria-label={labels.next} scroll={false}>
            ›
          </Link>
        )}
      </div>
      {!isToday && (
        <Link
          href={href(today)}
          scroll={false}
          className="inline-flex min-h-11 items-center rounded-full bg-accent-soft px-4 text-sm font-medium text-accent hover:brightness-95"
        >
          {labels.today}
        </Link>
      )}
    </div>
  );
}
