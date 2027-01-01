"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { inputBase } from "@/app/(clinic)/_ui/form";
import { toOrderCountAction } from "../clinic/actions";
import { Icon } from "./icons";
import { iconButton } from "./styles";

const WHEN = "clinic.reorder.when";
const LAST = "clinic.reorder.last";
export const REMINDERS = ["never", "ticket", "hours", "daily"] as const;
type Reminder = (typeof REMINDERS)[number];
const HOURS: Record<Reminder, number> = { never: Infinity, ticket: 0, hours: 4, daily: 20 };

const read = (): Reminder => {
  try {
    const kept = localStorage.getItem(WHEN) as Reminder | null;
    return kept && REMINDERS.includes(kept) ? kept : "never";
  } catch {
    return "never";
  }
};

/** Tells this computer when something needs ordering. Which computer, and how often, is chosen on the ordering screen. */
export function ReorderReminder() {
  const t = useTranslations();
  const path = usePathname();
  const before = useRef(path);
  const [count, setCount] = useState(0);
  useEffect(() => {
    const closedOne = before.current.startsWith("/clinic/checkout/") && path.startsWith("/clinic/tickets/");
    before.current = path;
    const when = read();
    if (when === "never" || /^\/clinic\/(orders|products)/u.test(path)) return;
    if (when === "ticket" && !closedOne) return;
    const last = Number(localStorage.getItem(LAST) ?? 0);
    if (when !== "ticket" && Date.now() - last < HOURS[when] * 3_600_000) return;
    let live = true;
    void toOrderCountAction().then((result) => {
      if (!live || !result.ok) return;
      localStorage.setItem(LAST, String(Date.now()));
      setCount(result.data);
    });
    return () => { live = false; };
  }, [path]);
  if (count === 0 || /^\/clinic\/(orders|products)/u.test(path)) return null;
  return (
    <div role="status" className="fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-3 z-30 flex items-center gap-3 rounded border border-rule bg-surface py-1 pr-1 pl-4 text-sm shadow-[var(--shadow-pop)] sm:left-auto sm:w-96 md:bottom-4 print:hidden">
      <Icon name="orders" size={20} className="text-warning-ink" />
      <span className="flex-1 py-2">{t("clinic.order.reminder", { n: count })} <Link prefetch={false} href="/clinic/orders" className="font-medium text-accent hover:underline">{t("clinic.order.reminderOpen")}</Link></span>
      <button type="button" className={iconButton} aria-label={t("clinic.close")} onClick={() => setCount(0)}><Icon name="close" size={18} /></button>
    </div>
  );
}

/** Kept on this computer, so the till can be reminded and the treatment room left alone. */
export function ReminderChoice() {
  const t = useTranslations();
  const [when, setWhen] = useState<Reminder | null>(null);
  useEffect(() => { const timer = setTimeout(() => setWhen(read()), 0); return () => clearTimeout(timer); }, []);
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      {t("clinic.order.remind")}
      <select
        value={when ?? "never"} disabled={when == null} className={inputBase}
        onChange={(e) => { const next = e.target.value as Reminder; localStorage.setItem(WHEN, next); setWhen(next); }}
      >
        {REMINDERS.map((r) => <option key={r} value={r}>{t(`clinic.order.when.${r}`)}</option>)}
      </select>
    </label>
  );
}
