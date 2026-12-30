"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "../../_ui/icons";

export type MenuGroup = { key: string; label: string; items: Array<{ href: string; label: string }> };

/** The settings' own menu: groups that fold, with the one being looked at open. On a phone it folds away as a whole. */
export function SideMenu({ groups, signOut }: { groups: MenuGroup[]; signOut: () => Promise<void> }) {
  const t = useTranslations();
  const path = usePathname();
  const here = groups.find((g) => g.items.some((i) => i.href === path));
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const list = (
    <ul className="py-2">
      {groups.map((g) => {
        const open = opened[g.key] ?? g === here;
        return (
          <li key={g.key}>
            <button type="button" aria-expanded={open} onClick={() => setOpened({ ...opened, [g.key]: !open })} className="flex min-h-11 w-full items-center justify-between gap-2 px-6 text-left text-sm font-medium hover:bg-surface-2">
              {g.label} <Icon name="down" size={16} className={`text-muted ${open ? "rotate-180" : ""}`} />
            </button>
            {open && (
              <ul className="pb-1">
                {g.items.map((i) => (
                  <li key={i.href}>
                    <Link href={i.href} aria-current={i.href === path ? "page" : undefined} className={`flex min-h-11 items-center border-l-2 py-1.5 pr-4 pl-8 text-sm pointer-fine:min-h-9 ${i.href === path ? "border-accent bg-accent-soft text-accent" : "border-transparent text-muted hover:text-foreground"}`}>{i.label}</Link>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
      <li><form action={signOut}><button type="submit" className="flex min-h-11 w-full items-center px-6 text-left text-sm font-medium hover:bg-surface-2">{t("nav.signOut")}</button></form></li>
    </ul>
  );
  return (
    <>
      <nav aria-label={t("clinic.nav.settings")} className="w-60 shrink-0 self-stretch border-r border-rule max-md:hidden print:hidden">{list}</nav>
      <details key={path} className="group border-b border-rule bg-strip md:hidden print:hidden">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
          <span>{here ? `${here.label} › ${here.items.find((i) => i.href === path)!.label}` : t("clinic.nav.settings")}</span>
          <Icon name="down" size={18} className="group-open:rotate-180" />
        </summary>
        <nav aria-label={t("clinic.nav.settings")} className="border-t border-rule bg-surface">{list}</nav>
      </details>
    </>
  );
}
