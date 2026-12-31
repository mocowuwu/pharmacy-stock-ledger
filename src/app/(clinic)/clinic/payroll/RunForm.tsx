"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import { payrollWarningsAction, runPayrollAction } from "../actions";
import type { Failure } from "../result";
import { Panel, Refusal, SaveBar } from "../../_ui/parts";
import { primary } from "../../_ui/styles";

export function RunForm({ next, today, stillIn }: { next: { from: string; to: string; payDay: string }; today: string; stillIn: number }) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState({ ...next, comment: "" });
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const [warnings, setWarnings] = useState<{ pendingOvertime: number; openStretches: number; unlinked: number } | null>(null);
  useEffect(() => {
    let current = true;
    void payrollWarningsAction(form.from, form.to).then((r) => { if (current && r.ok) setWarnings(r.data); });
    return () => { current = false; };
  }, [form.from, form.to]);
  const warning = (key: "pendingOvertime" | "openStretches" | "unlinked", href: string) =>
    warnings && warnings[key] > 0 && (
      <Alert tone="warning">{t(`clinic.payroll.warn.${key}`, { count: warnings[key] })} <Link href={href} className="font-medium underline">{t("clinic.payroll.warn.open")}</Link></Alert>
    );
  const date = (key: "from" | "to" | "payDay", max?: string) => (
    <Field label={t(`clinic.payroll.${key}`)}><input type="date" value={form[key]} max={max} onChange={(e) => e.target.value && setForm({ ...form, [key]: e.target.value })} className={inputClass} /></Field>
  );
  return (
    <>
      {stillIn > 0 && <Alert tone="notice">{t("clinic.payroll.stillIn", { count: stillIn })}</Alert>}
      {warning("pendingOvertime", "/clinic/attendance/review")}
      {warning("openStretches", "/clinic/attendance")}
      {warning("unlinked", "/clinic/attendance/places")}
      <Panel title={t("clinic.payroll.period")}>
        <div className="flex flex-col gap-3.5 px-5 pt-1 pb-5">
          <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-3">{date("from", today)}{date("to", today)}{date("payDay")}</div>
          <Field label={t("common.notes")}><input value={form.comment} maxLength={300} onChange={(e) => setForm({ ...form, comment: e.target.value })} className={inputClass} /></Field>
        </div>
      </Panel>
      <Refusal failure={failure} />
      <SaveBar>
        <button type="button" className={primary} disabled={busy} onClick={() => start(async () => { const r = await runPayrollAction(form); if (r.ok) router.replace(`/clinic/payroll/${r.data}`); else setFailure(r); })}>{t("clinic.payroll.calculate")}</button>
      </SaveBar>
    </>
  );
}
