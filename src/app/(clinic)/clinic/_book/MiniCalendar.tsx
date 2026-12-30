"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { addDay, isoWeekday } from "@/lib/attendance/schedule";
import { Icon } from "../../_ui/icons";
import { iconButton } from "../../_ui/parts";
import { addMonths, longDay, mondayOf, monthName, weekdayName } from "../../_ui/time";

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
  const first = mondayOf(month);
  const cells = Array.from({ length: 42 }, (_, i) => addDay(first, i));
  const weeks = isoWeekday(month) + 30 > 36 ? 42 : 35;
  return (
    <div className="px-2 pb-2">
      <div className="flex items-center justify-between">
        <span className="pl-2 text-sm font-semibold">{monthName(month, locale)}</span>
        <span>
          <button type="button" className={iconButton} aria-label={t("clinic.book.prevMonth")} onClick={() => setMonth(addMonths(month, -1))}><Icon name="left" size={16} /></button>
          <button type="button" className={iconButton} aria-label={t("clinic.book.nextMonth")} onClick={() => setMonth(addMonths(month, 1))}><Icon name="right" size={16} /></button>
        </span>
      </div>
      <div className="grid grid-cols-7 text-center text-xs text-faint">
        {[1, 2, 3, 4, 5, 6, 7].map((d) => <span key={d} className="py-1">{weekdayName(d, locale, "narrow")}</span>)}
      </div>
      <div className="grid grid-cols-7">
        {cells.slice(0, weeks).map((cell) => {
          const outside = cell.slice(0, 7) !== month.slice(0, 7);
          return (
            <button
              key={cell} type="button" onClick={() => onPick(cell)} aria-label={longDay(cell, locale)}
              aria-current={cell === day ? "date" : undefined}
              className={`tabular mx-auto flex h-9 w-9 items-center justify-center rounded-full text-sm md:h-8 md:w-8 ${
                cell === day ? "bg-accent font-semibold text-accent-contrast"
                  : cell === today ? "border border-accent font-semibold text-accent"
                  : outside ? "text-faint/60 hover:bg-accent-soft" : "hover:bg-accent-soft"
              }`}
            >
              {Number(cell.slice(8))}
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex items-center justify-between border-t border-rule pt-1 text-xs text-muted">
        <span>+</span>
        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
          <button
            key={n} type="button" onClick={() => onPick(addDay(day, n * 7))} aria-label={t("clinic.book.weeksAhead", { n })}
            className="tabular h-8 min-w-5 rounded font-medium hover:bg-accent-soft hover:text-accent"
          >
            {n}
          </button>
        ))}
        <span>{t("clinic.book.weeks")}</span>
      </div>
    </div>
  );
}
