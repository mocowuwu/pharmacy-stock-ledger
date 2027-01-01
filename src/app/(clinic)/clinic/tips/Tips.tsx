"use client";

import Link from "next/link";
import { useState, useTransition, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { listTips } from "@/lib/dal/clinic/money";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { payTipsAction } from "../actions";
import type { Failure } from "../result";
import { Check } from "../../_ui/fields";
import { Records, Tick } from "../../_ui/lists";
import { Dialog, Refusal, TitleBar } from "../../_ui/parts";
import { neutral, plain, primary } from "../../_ui/styles";
import { groupBy } from "@/lib/format/group";

/** Tips, and the ones the clinic still holds ticked and paid out together. */
export function Tips({ rows, children }: { rows: Awaited<ReturnType<typeof listTips>>["rows"]; children: ReactNode }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [picked, setPicked] = useState<string[]>([]);
  const [paying, setPaying] = useState<{ x: number; y: number } | null>(null);
  const [fromDrawer, setFromDrawer] = useState(true);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const open = rows.filter((r) => r.kind === "withheld" && !r.settledAt);
  const chosen = open.filter((r) => picked.includes(r.id));
  const byPerson = [...groupBy(chosen, (r) => r.employee)].map(([name, list]) => [name, list.reduce((sum, r) => sum + r.amount, 0)] as const);
  const sum = chosen.reduce((s, r) => s + r.amount, 0);
  const every = open.length > 0 && chosen.length === open.length;
  return (
    <>
      <TitleBar
        title={t("clinic.nav.tips")}
        actions={open.length > 0 && (
          <>
            <button type="button" className={plain} onClick={() => setPicked(every ? [] : open.map((r) => r.id))}>{t(every ? "clinic.list.pickNone" : "clinic.tips.pickAll")}</button>
            <button type="button" className={primary} disabled={chosen.length === 0} onClick={(e) => { setFailure(null); setPaying({ x: e.clientX, y: e.clientY }); }}>{t("clinic.tips.settle", { amount: formatMoney(sum) })}</button>
          </>
        )}
      >
        {children}
      </TitleBar>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("clinic.report.col.employee") }, { label: t("common.date") }, { label: t("clinic.giftCard.ticket") }, { label: t("common.status") }, { label: t("clinic.checkout.amount"), end: true }]}
          rows={rows.map((r) => ({
            key: r.id,
            lead: open.includes(r) && <Tick checked={picked.includes(r.id)} label={t("clinic.client.select", { name: `${r.employee} ${formatMoney(r.amount)}` })} onChange={(on) => setPicked(on ? [...picked, r.id] : picked.filter((x) => x !== r.id))} />,
            cells: [
              r.employee, <span key="d" className="tabular">{formatDateTime(r.createdAt, locale)}</span>, <Link prefetch={false} key="t" className="tabular text-accent hover:underline" href={`/clinic/tickets/${r.ticketId}`}>{r.ticket}</Link>,
              r.kind === "direct" ? t("clinic.checkout.tipDirect") : r.settledAt ? t(r.payrollId ? "clinic.tips.byPayroll" : "clinic.tips.settled", { date: formatDateTime(r.settledAt, locale) }) : t("clinic.tips.held"),
              <span key="a" className="tabular">{formatMoney(r.amount)}</span>,
            ],
          }))}
          empty={t("clinic.tips.none")}
          foot={[t("common.total"), "", "", "", <span key="s" className="tabular">{formatMoney(rows.reduce((s, r) => s + r.amount, 0))}</span>]}
        />
      </div>
      {paying && (
        <Dialog
          title={t("clinic.tips.settle", { amount: formatMoney(sum) })} at={paying} onClose={() => setPaying(null)}
          footer={
            <>
              <button type="button" className={neutral} onClick={() => setPaying(null)}>{t("common.cancel")}</button>
              <button type="button" className={primary} disabled={busy} onClick={() => start(async () => { const r = await payTipsAction({ ids: chosen.map((c) => c.id), drawerCategory: fromDrawer ? t("clinic.nav.tips") : null }); if (r.ok) { setPaying(null); setPicked([]); } else setFailure(r); })}>{t("clinic.tips.markPaid")}</button>
            </>
          }
        >
          <ul className="mb-1 divide-y divide-rule text-sm">{byPerson.map(([name, amount]) => <li key={name} className="flex justify-between py-2"><span>{name}</span><span className="tabular">{formatMoney(amount)}</span></li>)}</ul>
          <Check checked={fromDrawer} onChange={setFromDrawer}>{t("clinic.tips.fromDrawer")}</Check>
          <Refusal failure={failure} />
        </Dialog>
      )}
    </>
  );
}
