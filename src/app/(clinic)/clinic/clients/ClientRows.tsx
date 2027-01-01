"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatDate } from "@/lib/format/date";
import { Records, Tick } from "../../_ui/lists";
import { Avatar, Strip } from "../../_ui/parts";
import { primary } from "../../_ui/styles";
import { going } from "../../_ui/trail";

type Row = { id: string; number: string; firstName: string; lastName: string; phone: string | null; email: string | null; lastVisit: string | null };

/** The client list. Two ticked clients who are one person are merged with the button at the right. */
export function ClientRows({ rows, total, mayMerge, children }: { rows: Row[]; total: number; mayMerge: boolean; children: ReactNode }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const merge = () => { const to = `/clinic/clients/merge?a=${picked[0]}&b=${picked[1]}`; going(to); router.push(to); };
  return (
    <>
      <Strip end={mayMerge && <button type="button" className={primary} disabled={picked.length !== 2} title={picked.length === 1 ? t("clinic.client.pickTwo") : undefined} onClick={merge}>{t("clinic.client.merge")}</button>}>
        {children}
        <span className="text-sm text-muted italic">{t("clinic.client.found")} <span className="tabular">{total}</span></span>
      </Strip>
      <div className="px-0 sm:px-6">
        <Records sortable={false} find={false}
          columns={[{ label: t("clinic.client.firstName") }, { label: t("clinic.client.lastName"), wide: true }, { label: t("clinic.client.email") }, { label: t("clinic.client.phone") }, { label: t("clinic.client.lastVisitTitle") }]}
          empty={t("clinic.client.none")}
          rows={rows.map((r) => ({
            key: r.id, href: `/clinic/clients/${r.id}`,
            lead: (
              <>
                {mayMerge && <Tick checked={picked.includes(r.id)} label={t("clinic.client.select", { name: r.firstName })} onChange={(on) => setPicked(on ? [...picked, r.id].slice(-2) : picked.filter((x) => x !== r.id))} />}
                <Avatar name={`${r.firstName} ${r.lastName}`} />
              </>
            ),
            cells: [
              <span key="n">{r.firstName}<span className="narrow"> {r.lastName}</span></span>, r.lastName, r.email,
              <span key="p" className="tabular">{r.phone ?? r.number}</span>,
              r.lastVisit ? <span key="l" className="tabular">{formatDate(new Date(r.lastVisit), locale)}</span> : null,
            ],
          }))}
        />
      </div>
    </>
  );
}
