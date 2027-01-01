"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { switchClinic } from "@/app/actions";

export type ClinicChoice = { id: string; name: string };

/** The clinic this browser has open, for its other tabs. The session is what counts; this only tells them it changed. */
const KEY = "pharmacy.open-clinic";
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const write = (id: string) => { try { localStorage.setItem(KEY, id); } catch { /* private browsing: the other tabs are not told */ } };

/** Opens another clinic and loads the page again, so nothing of the first one is left on it. */
export function useClinicSwitch() {
  const [busy, start] = useTransition();
  const to = (id: string) => start(async () => {
    if (await switchClinic(id)) write(id);
    const here = new URL(window.location.href);
    // A report that was asked for one clinic would go on showing that one.
    if (here.searchParams.has("clinic")) { here.searchParams.delete("clinic"); window.location.replace(here); } else window.location.reload();
  });
  return { to, busy };
}

/**
 * Stops a tab that still shows the clinic somebody has left. The sign-in is one
 * for the whole browser: selling from this page would take the stock, and the
 * money, to the clinic that was opened in the other tab.
 */
export function ClinicGuard({ open, clinics }: { open: string; clinics: ClinicChoice[] }) {
  const t = useTranslations("clinics");
  const { to, busy } = useClinicSwitch();
  const [now, setNow] = useState(open);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    write(open);
    const look = () => setNow(read() ?? open);
    window.addEventListener("storage", look);
    window.addEventListener("pageshow", look);
    document.addEventListener("visibilitychange", look);
    return () => { window.removeEventListener("storage", look); window.removeEventListener("pageshow", look); document.removeEventListener("visibilitychange", look); };
  }, [open]);
  const moved = now !== open;
  useEffect(() => { if (moved && !dialog.current?.open) dialog.current?.showModal(); }, [moved]);
  if (!moved) return null;
  const name = (id: string) => clinics.find((c) => c.id === id)?.name ?? t("another");
  const button = "inline-flex min-h-11 items-center justify-center rounded-md px-4 text-sm font-medium disabled:opacity-50";
  return (
    <dialog ref={dialog} onCancel={(e) => e.preventDefault()} aria-labelledby="clinic-moved" className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-md bg-surface p-5 text-foreground shadow-2xl backdrop:bg-black/50">
      <h2 id="clinic-moved" className="text-lg font-semibold">{t("movedTitle", { name: name(now) })}</h2>
      <p className="mt-2 text-sm">{t("movedBody", { name: name(open) })}</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2.5">
        <button type="button" disabled={busy} onClick={() => to(open)} className={`${button} border border-line bg-surface`}>{t("backTo", { name: name(open) })}</button>
        <button type="button" disabled={busy} onClick={() => window.location.reload()} className={`${button} bg-accent text-accent-contrast`}>{t("goOn", { name: name(now) })}</button>
      </div>
    </dialog>
  );
}

/** The pharmacy sidebar's switch. */
export function ClinicSelect({ open, clinics }: { open: string; clinics: ClinicChoice[] }) {
  const t = useTranslations("clinics");
  const { to, busy } = useClinicSwitch();
  return (
    <label className="mb-2 block px-3 md:group-data-[collapsed=true]/side:hidden">
      <span className="mb-1 block text-xs text-sidebar-muted">{t("label")}</span>
      <select value={open} disabled={busy} onChange={(e) => to(e.target.value)} className="min-h-11 w-full rounded-lg border border-sidebar-rule bg-sidebar-hover px-2.5 text-base text-sidebar-ink md:text-sm">
        {clinics.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </label>
  );
}
