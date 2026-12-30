"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "./icons";

export type ClinicNavItem = { key: string; href: string; icon: IconName; label: string; badge?: number };

const isActive = (path: string, href: string) =>
  href === "/clinic" ? ["/clinic", "/clinic/list"].includes(path) : path === href || path.startsWith(`${href}/`);

/**
 * The row of icons across the top, and on a phone along the bottom where a
 * thumb is. What does not fit is behind More, which opens as a grid.
 */
export function TopBar({
  main, more, brand, userName, signOut,
}: {
  main: ClinicNavItem[];
  more: ClinicNavItem[];
  brand: string;
  userName: string;
  signOut: () => Promise<void>;
}) {
  const t = useTranslations();
  const path = usePathname();
  const [open, setOpen] = useState<"more" | "user" | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !root.current?.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  // On a phone four fit beside More; the others join its grid.
  const phoneMain = main.slice(0, 4);
  const phoneMore = [...main.slice(4), ...more];
  const inMore = (items: ClinicNavItem[]) => items.some((i) => isActive(path, i.href));

  const entry = (item: ClinicNavItem) => (
    <Link
      key={item.key} href={item.href} aria-current={isActive(path, item.href) ? "page" : undefined}
      className={`relative flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-[0.7rem] font-medium md:min-w-[4.75rem] md:flex-none md:px-2 ${
        isActive(path, item.href) ? "bg-accent-soft text-accent" : "text-clinic-icon hover:bg-surface-2"
      }`}
    >
      <Icon name={item.icon} size={22} />
      <span className="max-w-full truncate">{item.label}</span>
      {item.badge ? (
        <span className="tabular absolute top-0.5 left-1/2 ml-2 rounded-full bg-critical px-1.5 text-[0.65rem] leading-4 font-bold text-white">{item.badge}</span>
      ) : null}
    </Link>
  );
  const moreButton = (active: boolean) => (
    <button
      type="button" aria-expanded={open === "more"} onClick={() => setOpen(open === "more" ? null : "more")}
      className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-[0.7rem] font-medium md:min-w-[4.75rem] md:flex-none ${
        active || open === "more" ? "bg-accent-soft text-accent" : "text-clinic-icon hover:bg-surface-2"
      }`}
    >
      <Icon name="more" size={22} />
      {t("clinic.nav.more")}
    </button>
  );
  const grid = (items: ClinicNavItem[]) => (
    <div className="grid grid-cols-3 gap-1 p-2">
      {items.map((item) => (
        <Link
          key={item.key} href={item.href} onClick={() => setOpen(null)}
          className={`flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-md p-2 text-center text-xs font-medium ${
            isActive(path, item.href) ? "bg-accent-soft text-accent" : "text-clinic-icon hover:bg-surface-2"
          }`}
        >
          <Icon name={item.icon} size={24} />
          {item.label}
        </Link>
      ))}
    </div>
  );

  return (
    <div ref={root} className="contents print:hidden">
      <header className="sticky top-0 z-30 border-b border-rule bg-surface print:hidden">
        <div className="flex h-14 items-center gap-1 px-3 sm:px-5 md:h-[4.25rem]">
          <Link href="/clinic" className="mr-3 flex min-w-0 items-center gap-2.5">
            <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-base font-bold text-accent-contrast">
              {brand.trim().charAt(0).toUpperCase()}
            </span>
            <span className="truncate text-sm font-semibold md:hidden">{brand}</span>
          </Link>
          <nav aria-label={t("clinic.nav.menu")} className="hidden items-center gap-0.5 md:flex">
            {main.map(entry)}
            {more.length > 0 && (
              <div className="relative">
                {moreButton(inMore(more))}
                {open === "more" && (
                  <div className="absolute top-full right-0 z-40 mt-1 w-80 rounded-lg border border-rule bg-surface shadow-[var(--shadow-pop)]">{grid(more)}</div>
                )}
              </div>
            )}
          </nav>
          <div className="relative ml-auto">
            <button
              type="button" aria-expanded={open === "user"} onClick={() => setOpen(open === "user" ? null : "user")}
              className="flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm font-medium hover:bg-surface-2"
            >
              <span className="max-w-32 truncate sm:max-w-48">{userName}</span>
              <Icon name="down" size={16} />
            </button>
            {open === "user" && (
              <div className="absolute top-full right-0 z-40 mt-1 w-56 rounded-lg border border-rule bg-surface p-1.5 shadow-[var(--shadow-pop)]">
                <Link href="/" className="flex min-h-11 items-center gap-2.5 rounded-md px-3 text-sm hover:bg-surface-2">
                  <Icon name="pharmacy" size={18} /> {t("clinic.nav.pharmacy")}
                </Link>
                <form action={signOut}>
                  <button type="submit" className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm hover:bg-surface-2">
                    <Icon name="out" size={18} /> {t("nav.signOut")}
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </header>
      <nav
        aria-label={t("clinic.nav.menu")}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-surface px-1 pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
      >
        {open === "more" && (
          <div className="absolute inset-x-2 bottom-full mb-2 max-h-[70dvh] overflow-y-auto rounded-lg border border-rule bg-surface shadow-[var(--shadow-pop)]">{grid(phoneMore)}</div>
        )}
        <div className="flex">
          {phoneMain.map(entry)}
          {phoneMore.length > 0 && moreButton(inMore(phoneMore))}
        </div>
      </nav>
    </div>
  );
}
