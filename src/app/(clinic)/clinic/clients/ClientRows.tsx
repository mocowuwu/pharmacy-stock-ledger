"use client";

import Link from "next/link";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatDate } from "@/lib/format/date";
import { Avatar, outline, Panel } from "../../_ui/parts";

type Row = { id: string; number: string; firstName: string; lastName: string; phone: string | null; email: string | null; lastVisit: string | null };

export function ClientRows({ rows, total, mayMerge }: { rows: Row[]; total: number; mayMerge: boolean }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <>
      <div className="mb-2 flex min-h-11 flex-wrap items-center justify-between gap-2 text-sm">
        <span>{t("clinic.client.found")} <span className="tabular font-semibold">{total}</span></span>
        {mayMerge && picked.length > 0 && (
          picked.length === 2
            ? <Link href={`/clinic/clients/merge?a=${picked[0]}&b=${picked[1]}`} className={outline}>{t("clinic.client.merge")}</Link>
            : <span className="text-muted">{t("clinic.client.pickTwo")}</span>
        )}
      </div>
      <Panel className="@container">
        {rows.length === 0 && <p className="p-8 text-center text-muted">{t("clinic.client.none")}</p>}
        <ul className="divide-y divide-rule">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center hover:bg-accent-soft">
              {mayMerge && (
                <label className="flex h-14 w-11 shrink-0 items-center justify-center">
                  <input
                    type="checkbox" checked={picked.includes(r.id)} aria-label={t("clinic.client.select", { name: r.firstName })} className="h-5 w-5 accent-[var(--accent)]"
                    onChange={(e) => setPicked(e.target.checked ? [...picked, r.id].slice(-2) : picked.filter((x) => x !== r.id))}
                  />
                </label>
              )}
              <Link href={`/clinic/clients/${r.id}`} className={`flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-4 text-sm ${mayMerge ? "" : "pl-4"}`}>
                <Avatar name={`${r.firstName} ${r.lastName}`} />
                <span className="grid min-w-0 flex-1 gap-x-4 @2xl:grid-cols-[1.4fr_1.4fr_1fr_1fr]">
                  <span className="truncate font-semibold">{r.firstName} {r.lastName}</span>
                  <span className="truncate text-muted max-@2xl:hidden">{r.email}</span>
                  <span className="tabular truncate text-muted">{r.phone ?? r.number}</span>
                  <span className="tabular truncate text-muted max-@2xl:hidden">{r.lastVisit ? t("clinic.client.lastVisit", { date: formatDate(new Date(r.lastVisit), locale) }) : ""}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}
