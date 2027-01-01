import { useLocale } from "next-intl";
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/app/(clinic)/_ui/icons";
import { isoWeekday } from "@/lib/attendance/schedule";
import { weekdayName } from "@/app/(clinic)/_ui/time";
import { card } from "./look";

/** The day on a coloured block, and what happens that day beside it. */
export function WhenCard({ day, time, children }: { day: string; time: string | null; children: ReactNode }) {
  const locale = useLocale();
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
  return (
    <div className={`${card} flex overflow-hidden`}>
      <p className="tabular flex w-20 shrink-0 flex-col items-center justify-center gap-0.5 bg-(--button) px-1 py-4 text-center text-sm text-(--button-ink) sm:w-24">
        <span>{weekdayName(isoWeekday(day), locale)}</span><span className="text-base font-semibold">{date}</span><span>{day.slice(0, 4)}</span>
      </p>
      <div className="min-w-0 flex-1 px-4 py-3.5 text-sm">{time && <p className="tabular mb-1.5 text-lg">{time}</p>}{children}</div>
    </div>
  );
}

export function PlaceCard({ name, address }: { name: string; address: string | null }) {
  return (
    <div className={`${card} flex items-center gap-3 px-4 py-3.5`}>
      <Icon name="pin" size={24} className="shrink-0" />
      <p className="min-w-0"><span className="block text-base font-semibold">{name}</span>{address && <span className="block text-sm whitespace-pre-line text-muted">{address}</span>}</p>
    </div>
  );
}

/** A card with a small picture and a bold name over what it holds. */
export function InfoCard({ icon, title, side, children }: { icon: IconName; title: string; side?: ReactNode; children: ReactNode }) {
  return (
    <section className={`${card} p-4`}>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-[0.9375rem] font-semibold"><Icon name={icon} size={20} className="text-accent" />{title}</h2>{side}</div>
      {children}
    </section>
  );
}
