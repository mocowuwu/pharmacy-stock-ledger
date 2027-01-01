"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "./icons";
import { useRecalled } from "./remembered";

export type MenuItem = {
  href: string; label: string;
  /** How many are waiting there. Red when `alarm` says it cannot wait. */
  badge?: number; alarm?: boolean;
};
export type MenuGroup = { key: string; label: string; items: MenuItem[] };

/** A section's own menu: groups that fold, with the one being looked at open. On a phone it folds away as a whole. */
export function SideMenu({ label, groups, signOut }: { label: string; groups: MenuGroup[]; signOut?: () => Promise<void> }) {
  const t = useTranslations();
  const path = usePathname();
  const params = useSearchParams();
  const recalled = useRecalled();
  const items = groups.flatMap((g) => g.items);
  // Two entries can share a page and differ only in what they show there.
  const at = (items.find((i) => {
    const [where, asks] = i.href.split("?");
    return where === path && asks != null && [...new URLSearchParams(asks)].every(([k, v]) => params.get(k) === v);
  }) ?? items.find((i) => i.href === path))?.href;
  const here = groups.find((g) => g.items.some((i) => i.href === at));
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const count = (n: number | undefined, alarm: boolean | undefined) => (n ? <span className={`tabular rounded-full px-1.5 text-xs font-medium ${alarm ? "bg-critical text-white" : "bg-fill text-foreground"}`}>{n}</span> : null);
  const list = (
    <ul className="py-2">
      {groups.map((g) => {
        const open = opened[g.key] ?? g === here;
        // Folded away, a group still says that something in it is waiting.
        const waiting = open ? 0 : g.items.reduce((sum, i) => sum + (i.badge ?? 0), 0);
        return (
          <li key={g.key}>
            <button type="button" aria-expanded={open} onClick={() => setOpened({ ...opened, [g.key]: !open })} className="flex min-h-11 w-full items-center justify-between gap-2 px-6 text-left text-sm font-medium hover:bg-surface-2">
              <span className="flex items-center gap-2">{g.label} {count(waiting, g.items.some((i) => i.badge && i.alarm))}</span>
              <Icon name="down" size={16} className={`text-muted ${open ? "rotate-180" : ""}`} />
            </button>
            {open && (
              <ul className="pb-1">
                {g.items.map((i) => (
                  <li key={i.href}>
                    <Link prefetch={false} href={recalled(i.href)} aria-current={i.href === at ? "page" : undefined} className={`flex min-h-11 items-center justify-between gap-2 border-l-2 py-1.5 pr-4 pl-8 text-sm pointer-fine:min-h-9 ${i.href === at ? "border-accent bg-accent-soft text-accent" : "border-transparent text-muted hover:text-foreground"}`}>{i.label} {count(i.badge, i.alarm)}</Link>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
      {signOut && <li><form action={signOut}><button type="submit" className="flex min-h-11 w-full items-center px-6 text-left text-sm font-medium hover:bg-surface-2">{t("nav.signOut")}</button></form></li>}
    </ul>
  );
  return (
    <>
      <nav aria-label={label} className="w-60 shrink-0 self-stretch border-r border-rule max-md:hidden print:hidden">{list}</nav>
      <details key={at ?? path} className="group border-b border-rule bg-strip md:hidden print:hidden">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
          <span>{here ? `${here.label} › ${here.items.find((i) => i.href === at)!.label}` : label}</span>
          <Icon name="down" size={18} className="group-open:rotate-180" />
        </summary>
        <nav aria-label={label} className="border-t border-rule bg-surface">{list}</nav>
      </details>
    </>
  );
}
