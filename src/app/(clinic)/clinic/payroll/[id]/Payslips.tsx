"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { PayrollRun } from "@/lib/dal/clinic/staff";
import { isCut } from "@/lib/clinic/pay";
import { formatMoney } from "@/lib/format/money";
import { dropPayrollAction, redoPayrollAction } from "../../actions";
import type { Failure } from "../../result";
import { Records } from "../../../_ui/lists";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { neutral, outline, plain, primary } from "../../../_ui/styles";
import { duration, shortDay } from "../../../_ui/time";

type Person = PayrollRun["people"][number];
const signed = (n: number) => `${n < 0 ? "−" : ""}${formatMoney(Math.abs(n))}`;

/** Summary on screen; paper gets the summary, or a page for each person. */
export function Payslips({ run, people, letterhead }: {
  run: { id: string; payDay: string; comment: string | null; latest: boolean; voided: boolean }; people: Person[]; letterhead: ReactNode;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [open, setOpen] = useState<{ person: Person; what: "details" | "commission" } | null>(null);
  const [paper, setPaper] = useState<"summary" | "each" | null>(null);
  const [asking, setAsking] = useState<"redo" | "drop" | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => {
    if (!paper) return;
    window.print();
    const done = setTimeout(() => setPaper(null), 0);
    return () => clearTimeout(done);
  }, [paper]);
  const act = () =>
    start(async () => {
      const r = asking === "drop" ? await dropPayrollAction(run.id) : await redoPayrollAction(run.id);
      if (!r.ok) { setFailure(r); setAsking(null); return; }
      router.push(r.data ? `/clinic/payroll/${r.data}` : "/clinic/payroll");
    });
  const sum = (pick: (p: Person) => number) => people.reduce((s, p) => s + pick(p), 0);
  return (
    <>
      <div className={paper === "each" ? "print:hidden" : ""}>
        {letterhead}
        <Refusal failure={failure} />
        <Panel title={t("clinic.payroll.payDayWas", { date: run.payDay })}>
          {run.comment && <p className="px-5 pb-1 text-sm text-muted">{run.comment}</p>}
          <Records
            columns={[{ label: t("common.name") }, ...["wages", "commissions", "withheld", "total"].map((k) => ({ label: t(`clinic.payroll.col.${k}`), end: true })), { label: "", end: true }]}
            rows={people.map((p) => ({
              key: p.userId,
              cells: [
                p.name, ...[p.wage + p.fixed, p.commission + p.bonus, p.tips, p.total].map((n, i) => <span key={i} className="tabular">{signed(n)}</span>),
                <span key="x" className="inline-flex justify-end print:hidden">
                  <button type="button" className={plain} onClick={() => setOpen({ person: p, what: "details" })}>{t("clinic.payroll.details")}</button>
                  <button type="button" className={plain} disabled={p.detail.length === 0} onClick={() => setOpen({ person: p, what: "commission" })}>{t("clinic.payroll.commission")}</button>
                </span>,
              ],
            }))}
            empty={t("clinic.payroll.nobody")}
          />
          <p className="px-5 py-4 text-right"><span className="text-muted">{t("clinic.payroll.totalPay")}: </span><span className="tabular text-xl font-medium">{signed(sum((p) => p.total))}</span></p>
        </Panel>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5 print:hidden">
          {run.latest && <span className="mr-auto flex gap-2"><button type="button" className={plain} onClick={() => setAsking("redo")}>{t("clinic.payroll.recalculate")}</button><button type="button" className={`${plain} text-critical!`} onClick={() => setAsking("drop")}>{t("clinic.payroll.delete")}</button></span>}
          <button type="button" className={outline} onClick={() => setPaper("summary")}>{t("clinic.payroll.printSummary")}</button>
          <button type="button" className={outline} onClick={() => setPaper("each")}>{t("clinic.payroll.printEach")}</button>
          <a href={`/clinic/payroll/${run.id}/export`} className={outline}>CSV</a>
          <a href={`/clinic/payroll/${run.id}/export?format=xlsx`} className={outline}>Excel</a>
        </div>
      </div>
      {paper === "each" && (
        <div className="hidden print:block">
          {people.map((p) => <section key={p.userId} className="break-after-page last:break-after-auto">{letterhead}<h2 className="mb-3 text-base font-semibold">{p.name}</h2><Slip person={p} /><Lines person={p} /></section>)}
        </div>
      )}
      {open && <Dialog title={open.person.name} wide={open.what === "commission"} onClose={() => setOpen(null)}>{open.what === "details" ? <Slip person={open.person} /> : <div className="p-5"><Lines person={open.person} /></div>}</Dialog>}
      {asking && (
        <Dialog
          title={t(asking === "drop" ? "clinic.payroll.deleteTitle" : "clinic.payroll.recalculate")} onClose={() => setAsking(null)}
          footer={<><button type="button" className={neutral} onClick={() => setAsking(null)}>{t("common.cancel")}</button><button type="button" className={primary} disabled={busy} onClick={act}>{t(asking === "drop" ? "clinic.payroll.delete" : "clinic.payroll.recalculate")}</button></>}
        >
          <p className="text-sm">{t(asking === "drop" ? "clinic.payroll.deleteText" : "clinic.payroll.redoText")}</p>
        </Dialog>
      )}
    </>
  );
}

function Slip({ person: p }: { person: Person }) {
  const t = useTranslations();
  const cut = p.detail.reduce((sum, d) => sum + (isCut(d.kind) ? d.commission : 0), 0);
  // Paid the wage in place of commission, the cut was not paid either.
  const shownCut = p.commission === 0 && p.wage > 0 ? 0 : cut;
  const line = (label: string, value: string, strong = false) => <div className={`flex justify-between gap-3 py-1.5 ${strong ? "border-t border-rule font-medium" : ""}`}><dt className={strong ? "" : "text-muted"}>{label}</dt><dd className="tabular">{value}</dd></div>;
  return (
    <dl className="text-sm print:max-w-md">
      {line(t("clinic.payroll.regular"), duration(p.regularMinutes))}
      {p.overtimeMinutes > 0 && line(t("clinic.payroll.overtime"), duration(p.overtimeMinutes))}
      {line(t("clinic.payroll.col.wages"), signed(p.wage))}
      {p.fixed !== 0 && line(t("clinic.payroll.fixed"), signed(p.fixed))}
      {line(t("clinic.payroll.serviceSales"), signed(p.serviceSales))}
      {line(t("clinic.payroll.productSales"), signed(p.productSales))}
      {line(t("clinic.payroll.commission"), signed(p.commission - shownCut))}
      {shownCut !== 0 && line(t("clinic.payroll.cut"), signed(shownCut))}
      {p.bonus !== 0 && line(t("clinic.payroll.bonus"), signed(p.bonus))}
      {line(t("clinic.payroll.col.withheld"), signed(p.tips))}
      {line(t("clinic.payroll.col.total"), signed(p.total), true)}
    </dl>
  );
}

/** Ticket by ticket, what the commission was worked out on. */
function Lines({ person: p }: { person: Person }) {
  const t = useTranslations();
  const locale = useLocale();
  if (p.detail.length === 0) return null;
  return (
    <div className="relative overflow-x-auto text-sm">
      <h3 className="mb-1 hidden font-medium print:block">{t("clinic.payroll.commission")}</h3>
      <table className="w-full min-w-[32rem]">
        <thead><tr className="border-b border-rule text-left text-muted">{["day", "ticket", "what", "base", "commission", "bonus"].map((k, i) => <th key={k} scope="col" className={`py-2 pr-3 font-normal ${i > 2 ? "text-right" : ""}`}>{t(`clinic.payroll.line.${k}`)}</th>)}</tr></thead>
        <tbody>
          {p.detail.map((d, i) => (
            <tr key={i} className="border-b border-rule">
              <td className="py-2 pr-3 whitespace-nowrap">{shortDay(d.day, locale)}</td><td className="tabular pr-3">{d.ticket}</td><td className="pr-3">{d.name}{isCut(d.kind) && <span className="text-muted"> · {t("clinic.payroll.cut")}</span>}</td>
              <td className="tabular pr-3 text-right">{signed(d.base)}</td><td className="tabular pr-3 text-right">{signed(d.commission)}</td><td className="tabular text-right">{d.bonus ? signed(d.bonus) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
