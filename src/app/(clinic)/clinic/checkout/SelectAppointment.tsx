"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { addDay } from "@/lib/attendance/schedule";
import { formatMoney } from "@/lib/format/money";
import { DayPick } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { SearchBox, useFilter } from "../../_ui/lists";
import { Panel } from "../../_ui/parts";
import { iconButton, outline, primary } from "../../_ui/styles";
import { longDay } from "../../_ui/time";

type Row = {
  id: string; number: string; clientName: string | null; clientId: string | null; lines: string | null; employees: string | null; amount: string;
  day: string; from: string; to: string | null;
};

/** The day's tickets waiting to be paid. One is chosen at once; several are ticked and paid for together. */
export function SelectAppointment({ rows, day, today, searching, selected }: { rows: Row[]; day: string; today: string; searching: boolean; selected: string | null }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const { set, busy } = useFilter();
  // Kept whole, so that somebody from another day stays chosen while looking around.
  const [picked, setPicked] = useState<Row[]>(rows.filter((r) => r.id === selected));
  const [payerId, setPayerId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const payer = picked.find((r) => r.id === payerId && r.clientId) ?? picked.find((r) => r.clientId) ?? null;
  const drop = (id: string) => {
    const left = picked.filter((r) => r.id !== id);
    setPicked(left);
    if (left.length === 0) setOpen(false);
  };
  const toggle = (row: Row) => (picked.some((r) => r.id === row.id) ? drop(row.id) : setPicked([...picked, row]));
  const go = (to: string) => set({ day: to === today ? null : to, q: null, select: null });
  const group = () => router.push(`/clinic/checkout/group?tickets=${picked.map((r) => r.id).join(",")}${payer ? `&payer=${payer.id}` : ""}`);
  const days = [...new Set(rows.map((r) => r.day))].sort((a, b) => (a === day ? -1 : b === day ? 1 : b.localeCompare(a)));
  const name = (r: Row) => r.clientName || t("clinic.book.walkIn");
  const when = (r: Row) => (r.to ? `${r.from} – ${r.to}` : r.from);
  const payerMark = <span className="inline-flex min-h-9 items-center gap-1 text-sm"><Icon name="group" size={17} /> {t("clinic.checkout.payer")}</span>;
  const link = "inline-flex min-h-11 items-center text-sm text-accent hover:underline pointer-fine:min-h-9";

  return (
    <div className="mx-auto w-full max-w-5xl p-3 sm:p-6">
      <Panel className={`p-4 sm:p-5 ${busy ? "opacity-70" : ""}`}>
        <h2 className="mb-3 text-lg">{t("clinic.checkout.select")}</h2>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <button type="button" className={`${outline} uppercase`} onClick={() => go(today)}>{t("clinic.book.today")}</button>
          <span className="flex">
            <button type="button" className={iconButton} aria-label={t("clinic.book.previous")} onClick={() => go(addDay(day, -1))}><Icon name="left" /></button>
            <button type="button" className={iconButton} aria-label={t("clinic.book.next")} onClick={() => go(addDay(day, 1))}><Icon name="right" /></button>
          </span>
          <DayPick value={day} onChange={go} label={t("clinic.book.when")} className="pointer-fine:text-[0.9375rem]" />
          <SearchBox placeholder={t("clinic.checkout.searchClient")} className="w-full sm:ml-auto sm:w-64" />
        </div>
        {rows.length === 0 && <p className="py-12 text-center text-sm text-muted italic">{t(searching ? "clinic.checkout.noMatch" : "clinic.checkout.noneOpen")}</p>}
        <div className="@container">
          {days.map((date) => (
            <section key={date} aria-label={longDay(date, locale)} className="mt-4">
              <h3 className="border-b border-rule pb-1 text-xs text-muted">{longDay(date, locale)}{date < day && !searching && <span> · {t("clinic.checkout.leftOpen")}</span>}</h3>
              <ul>
                {rows.filter((r) => r.day === date).map((r) => {
                  const on = picked.some((p) => p.id === r.id);
                  return (
                    <li key={r.id} className="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-2 border-b border-rule text-sm @2xl:grid-cols-[2.75rem_minmax(0,1.3fr)_8rem_minmax(0,1fr)_7rem_7.5rem]">
                      <label className="flex min-h-11 cursor-pointer items-center justify-center"><input type="checkbox" checked={on} onChange={() => toggle(r)} aria-label={t("clinic.client.select", { name: name(r) })} className="h-5 w-5 accent-[var(--accent)] pointer-fine:h-[1.125rem] pointer-fine:w-[1.125rem]" /></label>
                      <span className="min-w-0 py-2"><span className="block truncate">{name(r)}</span><span className="block truncate text-xs text-muted">{r.lines ?? r.number}</span><span className="tabular block truncate text-xs text-muted @2xl:hidden">{[when(r), r.employees].filter(Boolean).join(" · ")}</span></span>
                      <span className="tabular @max-2xl:hidden">{when(r)}</span>
                      <span className="truncate @max-2xl:hidden">{r.employees}</span>
                      <span className="tabular text-right @max-2xl:hidden">{formatMoney(Number(r.amount))}</span>
                      <span className="pr-1 text-right">
                        {!on || picked.length === 1 ? <Link prefetch={false} href={`/clinic/checkout/${r.id}`} className={link}>{t("clinic.checkout.selectOne")}</Link>
                          : payer?.id === r.id ? payerMark
                          : r.clientId ? <button type="button" className={link} onClick={() => setPayerId(r.id)}>{t("clinic.checkout.makePayer")}</button> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </Panel>
      {picked.length > 0 && (
        <div className="sticky bottom-16 z-20 mt-3 flex flex-wrap items-center justify-end gap-3 bg-surface py-2 md:bottom-0">
          {selected && picked.length === 1 && <p className="mr-auto text-sm text-muted">{t("clinic.checkout.tickMore")}</p>}
          <button type="button" className={outline} onClick={() => setOpen(true)}>{t("clinic.checkout.manage")}</button>
          <button type="button" className={primary} disabled={picked.length < 2} onClick={group}>{t("clinic.checkout.groupCheckout", { n: picked.length })}</button>
        </div>
      )}
      {open && (
        <div role="dialog" aria-label={t("clinic.checkout.selected", { n: picked.length })} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }} className="fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-fill shadow-[var(--shadow-pop)] sm:w-[23rem]">
          <div className="flex min-h-14 items-center gap-2 border-b border-rule bg-surface px-3">
            <button type="button" autoFocus className={iconButton} aria-label={t("clinic.close")} onClick={() => setOpen(false)}><Icon name="right" /></button>
            <h2 className="text-lg">{t("clinic.checkout.selected", { n: picked.length })}</h2>
          </div>
          <ul className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
            {picked.map((r) => (
              <li key={r.id} className="bg-surface p-4 text-sm shadow-[0_1px_3px_rgba(0,0,0,0.25)]">
                <p className="mb-3 text-lg italic">{name(r)}</p>
                <p className="mb-2.5 flex gap-2.5"><Icon name="time" size={18} className="mt-0.5 shrink-0" /><span className="tabular">{when(r)}<span className="block">{longDay(r.day, locale)}</span></span></p>
                {r.lines && <p className="mb-2.5 flex gap-2.5"><Icon name="services" size={18} className="mt-0.5 shrink-0" />{r.lines}</p>}
                {r.employees && <p className="flex gap-2.5"><Icon name="employees" size={18} className="mt-0.5 shrink-0" />{t("clinic.checkout.employeeIs", { name: r.employees })}</p>}
                <p className="mt-1 flex justify-end gap-4">
                  {payer?.id === r.id ? payerMark : r.clientId && <button type="button" className={link} onClick={() => setPayerId(r.id)}>{t("clinic.checkout.makePayer")}</button>}
                  <button type="button" className={link} onClick={() => drop(r.id)}>{t("clinic.checkout.leaveOut")}</button>
                </p>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-3 border-t border-rule bg-surface p-3">
            <button type="button" className={outline} onClick={() => { setPicked([]); setOpen(false); }}>{t("clinic.checkout.removeAll")}</button>
            <button type="button" className={primary} disabled={picked.length < 2} onClick={group}>{t("clinic.checkout.groupCheckout", { n: picked.length })}</button>
          </div>
        </div>
      )}
    </div>
  );
}
