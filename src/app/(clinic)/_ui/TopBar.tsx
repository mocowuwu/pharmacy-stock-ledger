"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useClinicSwitch, type ClinicChoice } from "@/components/ClinicSwitch";
import { MAKER } from "@/lib/brand";
import { punchAction } from "../clinic/actions";
import { Icon, type IconName } from "./icons";
import { arrived, useRecalled } from "./remembered";
import { GOING, visited } from "./trail";

export type ClinicNavItem = { key: string; href: string; icon: IconName; label: string; badge?: number; also?: string[] };
export type Notice = { key: string; href: string; text: string };

/** The entry a page belongs to: the closest one, since the schedule lives below the employees. */
function current(path: string, items: ClinicNavItem[]): string | null {
  const within = (at: string) => (at === "/clinic" ? path === at : path === at || path.startsWith(`${at}/`));
  const under = items.flatMap((i) => [i.href, ...(i.also ?? [])].filter(within).map((at) => ({ key: i.key, at })));
  return under.sort((a, b) => b.at.length - a.at.length)[0]?.key ?? null;
}

/** Where a click is taking this person, until the page is there: the menu and a thin line answer at once. */
function useGoing(here: string) {
  const [next, setNext] = useState<{ from: string; to: string } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const go = (to: string) => {
      const from = window.location.pathname + window.location.search;
      if (to.split("#")[0] === from) return;
      setNext({ from, to });
      clearTimeout(timer);
      timer = setTimeout(() => setNext(null), 12_000);
    };
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented && !(e.target as Element).closest?.("a[href]")) return;
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element).closest?.("a[href]");
      const href = link?.getAttribute("href");
      if (!link || !href?.startsWith("/clinic") || link.hasAttribute("download") || link.getAttribute("target")) return;
      go(href);
    };
    const asked = (e: Event) => go((e as CustomEvent<string>).detail);
    document.addEventListener("click", click);
    window.addEventListener(GOING, asked);
    return () => { clearTimeout(timer); document.removeEventListener("click", click); window.removeEventListener(GOING, asked); };
  }, []);
  return next && next.from === here ? next.to : null;
}

/**
 * The row of icons across the top, and on a phone along the bottom where a
 * thumb is. What does not fit is behind More, which opens as a grid.
 */
export function TopBar({ who, main, more, home, demo, brand, logo, places, userName, notices, messages, onClock, staff, signOut }: {
  /** The account and clinic, under which this browser remembers how screens were left. */
  who: string;
  main: ClinicNavItem[];
  more: ClinicNavItem[];
  /** Where this person starts, which is where the logo leads. */
  home: string;
  /** Samples, on a page anybody may try: said on every screen. */
  demo: boolean;
  brand: string;
  logo: string | null;
  /** The clinic that is open, and those to choose from; none when there is only one. */
  places: { open: string; clinics: ClinicChoice[] };
  userName: string;
  notices: Notice[];
  /** Messages waiting to be sent, or null for somebody who sends none. */
  messages: number | null;
  /** Whether this person is clocked in, or null when they are not on the staff list. */
  onClock: boolean | null;
  /** False for an attendance account, which has one page and no menu. */
  staff: boolean;
  signOut: () => Promise<void>;
}) {
  const t = useTranslations();
  const path = usePathname();
  const params = useSearchParams().toString();
  const url = params ? `${path}?${params}` : path;
  const next = useGoing(url);
  const clinic = useClinicSwitch();
  const placeName = places.clinics.find((c) => c.id === places.open)?.name;
  const [open, setOpen] = useState<{ what: "more" | "user" | "bell"; at: string } | null>(null);
  const [busy, start] = useTransition();
  const root = useRef<HTMLDivElement>(null);
  // A menu belongs to the page it was opened on.
  const shown = open?.at === url ? open.what : null;
  const toggle = (what: "more" | "user" | "bell") => setOpen(shown === what ? null : { what, at: url });

  useEffect(() => { visited(url); arrived(who, url); }, [who, url]);
  const recalled = useRecalled();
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
  const here = current((next ?? path).split(/[?#]/u)[0], [...main, ...more]);
  const inMore = (items: ClinicNavItem[]) => items.some((i) => i.key === here);
  const look = (on: boolean) => (on ? "bg-accent-soft text-accent" : "text-clinic-icon hover:bg-surface-2");
  const cell = "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 text-[0.6875rem] leading-none font-medium md:h-full md:min-w-[4.25rem] md:flex-none md:px-2 max-md:h-14";

  const entry = (item: ClinicNavItem) => (
    <Link prefetch={false} key={item.key} href={recalled(item.href)} aria-current={item.key === here ? "page" : undefined} className={`${cell} ${look(item.key === here)}`}>
      <Icon name={item.icon} size={22} />
      <span className="max-w-full truncate leading-tight">{item.label}</span>
      {item.badge ? <span className="tabular absolute top-1 left-1/2 ml-1.5 rounded-full bg-critical px-1.5 text-[0.625rem] leading-4 font-bold text-white">{item.badge}</span> : null}
    </Link>
  );
  const moreButton = (active: boolean) => (
    <button type="button" aria-expanded={shown === "more"} onClick={() => toggle("more")} className={`${cell} ${look(active || shown === "more")}`}>
      <Icon name="more" size={22} />
      <span className="leading-tight">{t("clinic.nav.more")}</span>
    </button>
  );
  const grid = (items: ClinicNavItem[]) => (
    <div className="grid grid-cols-3 p-1.5">
      {items.map((item) => (
        <Link prefetch={false}
          key={item.key} href={recalled(item.href)} onClick={() => setOpen(null)}
          className={`flex min-h-[4.25rem] flex-col items-center justify-center gap-1.5 rounded-sm p-1.5 text-center text-xs ${look(item.key === here)}`}
        >
          <Icon name={item.icon} size={22} />
          {item.label}
        </Link>
      ))}
    </div>
  );
  const drop = "absolute top-full z-40 border border-rule bg-surface shadow-[var(--shadow-pop)]";
  const round = "relative inline-flex h-11 w-11 items-center justify-center rounded-full text-clinic-icon hover:bg-surface-2";
  const dot = (n: number) => <span className="tabular absolute top-1 right-0.5 rounded-full bg-critical px-1 text-[0.625rem] leading-4 font-bold text-white">{n}</span>;
  const row = "flex min-h-11 w-full items-center gap-2.5 px-4 text-left text-sm hover:bg-surface-2";

  return (
    <div ref={root} className="contents print:hidden">
      <header className="sticky top-0 z-30 border-b border-rule bg-surface shadow-[0_1px_4px_rgba(0,0,0,0.12)] print:hidden">
        <div className="flex h-12 items-center px-3 sm:px-5 md:h-14">
          <Link prefetch={false} href={recalled(home)} className="min-h-11 mr-3 flex min-w-0 items-center gap-2.5 md:mr-5">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- the clinic's own upload, served by this app
              <img src={logo} alt={brand} className="h-9 max-w-28 object-contain" />
            ) : (
              <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent text-base font-bold text-accent-contrast">{brand.trim().charAt(0).toUpperCase()}</span>
            )}
            <span className={`truncate text-sm font-medium ${staff ? "md:hidden" : ""}`}>{placeName ?? brand}</span>
          </Link>
          {demo && <span title={t("app.demoHint")} className="mr-3 shrink-0 rounded-sm bg-warning-soft px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide text-warning-ink uppercase">{t("app.demoBadge")}</span>}
          <nav aria-label={t("clinic.nav.menu")} className="hidden h-full items-stretch md:flex">
            {main.map(entry)}
            {more.length > 0 && (
              <div className="relative">
                {moreButton(inMore(more))}
                {shown === "more" && <div className={`${drop} left-1/2 max-h-[calc(100dvh-5rem)] w-[19rem] -translate-x-1/2 overflow-y-auto max-xl:left-auto max-xl:right-0 max-xl:translate-x-0`}>{grid(more)}</div>}
              </div>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-0.5">
            {messages != null && (
              <Link prefetch={false} href="/clinic/messages" className={round} aria-label={t("clinic.nav.messages")} title={t("clinic.nav.messages")}>
                <Icon name="chat" size={21} />{messages > 0 && dot(messages)}
              </Link>
            )}
            {staff && <div className="relative">
              <button type="button" className={round} aria-expanded={shown === "bell"} aria-label={t("clinic.nav.notices")} title={t("clinic.nav.notices")} onClick={() => toggle("bell")}>
                <Icon name="bell" size={21} />{notices.length > 0 && dot(notices.length)}
              </button>
              {shown === "bell" && (
                <div className={`${drop} right-0 w-72 py-1 max-sm:-right-24`}>
                  {notices.length === 0 && <p className="px-4 py-3 text-sm text-muted">{t("clinic.nav.noNotices")}</p>}
                  {notices.map((n) => <Link prefetch={false} key={n.key} href={n.href} onClick={() => setOpen(null)} className={`${row} py-2`}>{n.text}</Link>)}
                </div>
              )}
            </div>}
            <div className="relative">
              <button type="button" aria-expanded={shown === "user"} aria-label={[userName, placeName].filter(Boolean).join(", ")} onClick={() => toggle("user")} className="flex min-h-11 items-center gap-1 rounded px-2 text-sm hover:bg-surface-2">
                <span className="flex max-w-24 flex-col text-left leading-tight max-sm:hidden sm:max-w-44">
                  <span className="truncate">{userName}</span>
                  {placeName && <span className="truncate text-xs font-medium text-accent">{placeName}</span>}
                </span>
                <Icon name={placeName ? "pin" : "clients"} size={20} className="text-clinic-icon sm:hidden" />
                <Icon name="down" size={16} />
              </button>
              {shown === "user" && (
                <div className={`${drop} right-0 max-h-[calc(100dvh-5rem)] w-64 overflow-y-auto py-1`}>
                  <p className="border-b border-rule px-4 py-2 text-sm font-medium">{userName}</p>
                  {places.clinics.length > 0 && (
                    <div role="group" aria-label={t("clinics.label")} className="border-b border-rule pb-1">
                      <p className="px-4 pt-2 pb-0.5 text-xs text-muted">{t("clinics.label")}</p>
                      {places.clinics.map((c) => (
                        <button key={c.id} type="button" className={`${row} ${c.id === places.open ? "font-medium text-accent" : ""}`} aria-current={c.id === places.open || undefined} disabled={clinic.busy} onClick={() => (c.id === places.open ? setOpen(null) : clinic.to(c.id))}>
                          <Icon name={c.id === places.open ? "check" : "pin"} size={18} /> <span className="min-w-0 truncate">{c.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {onClock != null && (
                    <button type="button" className={row} disabled={busy} onClick={() => start(async () => { await punchAction({ on: !onClock }); setOpen(null); })}>
                      <Icon name="time" size={18} /> {t(onClock ? "clinic.clock.clockOut" : "clinic.clock.clockIn")}
                    </button>
                  )}
                  {staff && <Link prefetch={false} href="/clinic/guides" className={row}><Icon name="help" size={18} /> {t("clinic.nav.guides")}</Link>}
                  <Link prefetch={false} href="/change-password" className={row}><Icon name="key" size={18} /> {t("auth.changePasswordTitle")}</Link>
                  <form action={signOut}><button type="submit" className={row}><Icon name="out" size={18} /> {t("nav.signOut")}</button></form>
                  <p className="border-t border-rule px-4 py-2 text-[0.6875rem] tracking-[0.16em] text-faint">{MAKER}</p>
                </div>
              )}
            </div>
          </div>
        </div>
        {next && (
          <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden">
            <div className="h-full w-1/3 bg-accent" style={{ animation: "clinic-loading 1s linear 120ms infinite both" }} />
          </div>
        )}
      </header>
      {main.length > 0 && <nav
        aria-label={t("clinic.nav.menu")}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-surface px-1 pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
      >
        {shown === "more" && <div className="absolute inset-x-2 bottom-full mb-2 max-h-[70dvh] overflow-y-auto rounded border border-rule bg-surface shadow-[var(--shadow-pop)]">{grid(phoneMore)}</div>}
        <div className="flex">
          {phoneMain.map(entry)}
          {phoneMore.length > 0 && moreButton(inMore(phoneMore))}
        </div>
      </nav>}
    </div>
  );
}
