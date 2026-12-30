"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { addDay, isoWeekday } from "@/lib/attendance/schedule";
import { Icon } from "../../_ui/icons";
import { iconButton } from "../../_ui/styles";
import { addMonths, longDay, monthName, monthShort, weekdayName } from "../../_ui/time";

/** A month to jump around in, and "+ n weeks" for booking the next visit. */
export function MiniCalendar({ day, today, onPick }: { day: string; today: string; onPick: (day: string) => void }) {
  const t = useTranslations();
  const locale = useLocale();
  const [month, setMonth] = useState(`${day.slice(0, 7)}-01`);
  const [shownFor, setShownFor] = useState(day);
  // Follows the book when it moves, without losing a month being browsed.
  if (shownFor !== day) {
    setShownFor(day);
    setMonth(`${day.slice(0, 7)}-01`);
  }
  const lead = isoWeekday(month) - 1;
  const length = Number(addDay(addMonths(month, 1), -1).slice(8));
  return (
    <div className="px-2.5 pb-1.5">
      <div className="flex items-center justify-between">
        <label className="relative inline-flex min-h-11 items-center gap-1 rounded pl-1.5 text-sm font-medium tracking-wide uppercase has-focus-visible:ring-2 has-focus-visible:ring-accent pointer-fine:min-h-9">
          {monthShort(month, locale)} {month.slice(0, 4)} <Icon name="down" size={14} />
          <select value={month} aria-label={t("clinic.book.monthPick")} onChange={(e) => setMonth(e.target.value)} className="absolute inset-0 w-full cursor-pointer opacity-0">
            {Array.from({ length: 37 }, (_, i) => addMonths(month, i - 18)).map((m) => <option key={m} value={m}>{monthName(m, locale)}</option>)}
          </select>
        </label>
        <span>
          <button type="button" className={iconButton} aria-label={t("clinic.book.prevMonth")} onClick={() => setMonth(addMonths(month, -1))}><Icon name="left" size={18} /></button>
          <button type="button" className={iconButton} aria-label={t("clinic.book.nextMonth")} onClick={() => setMonth(addMonths(month, 1))}><Icon name="right" size={18} /></button>
        </span>
      </div>
      <div className="grid grid-cols-7 border-b border-rule pb-1 text-center text-xs text-faint">
        {[1, 2, 3, 4, 5, 6, 7].map((d) => <span key={d} className="py-1">{weekdayName(d, locale).slice(0, 2)}</span>)}
      </div>
      <div className="grid grid-cols-7 items-center pt-1">
        {lead > 0 && <span aria-hidden="true" className="pl-2 text-xs text-faint uppercase" style={{ gridColumn: `span ${lead}` }}>{lead > 1 && monthShort(month, locale)}</span>}
        {Array.from({ length }, (_, i) => addDay(month, i)).map((cell) => (
          <button
            key={cell} type="button" onClick={() => onPick(cell)} aria-label={longDay(cell, locale)}
            aria-current={cell === day ? "date" : undefined}
            className={`tabular mx-auto flex h-10 w-10 items-center justify-center rounded-full text-[0.8125rem] pointer-fine:h-7 pointer-fine:w-7 ${
              cell === day ? "bg-accent text-accent-contrast" : cell === today ? "border border-accent text-accent" : "hover:bg-accent-soft"
            }`}
          >
            {Number(cell.slice(8))}
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex items-center justify-between border-t border-rule px-1 pt-0.5 text-xs text-muted">
        <span aria-hidden="true">+</span>
        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
          <button
            key={n} type="button" onClick={() => onPick(addDay(day, n * 7))} aria-label={t("clinic.book.weeksAhead", { n })}
            className="tabular h-11 min-w-6 rounded text-foreground hover:bg-accent-soft hover:text-accent pointer-fine:h-8 pointer-fine:min-w-5"
          >
            {n}
          </button>
        ))}
        <span>{t("clinic.book.weeks")}</span>
      </div>
    </div>
  );
}
