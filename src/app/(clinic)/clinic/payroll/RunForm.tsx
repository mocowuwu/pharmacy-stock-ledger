"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import { runPayrollAction } from "../actions";
import type { Failure } from "../result";
import { Panel, Refusal, SaveBar } from "../../_ui/parts";
import { primary } from "../../_ui/styles";

export function RunForm({ next, today, stillIn, pendingOvertime }: { next: { from: string; to: string; payDay: string }; today: string; stillIn: number; pendingOvertime: number }) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState({ ...next, comment: "" });
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const date = (key: "from" | "to" | "payDay", max?: string) => (
    <Field label={t(`clinic.payroll.${key}`)}><input type="date" value={form[key]} max={max} onChange={(e) => e.target.value && setForm({ ...form, [key]: e.target.value })} className={inputClass} /></Field>
  );
  return (
    <>
      {stillIn > 0 && <Alert tone="notice">{t("clinic.payroll.stillIn", { count: stillIn })}</Alert>}
      {pendingOvertime > 0 && <Alert tone="notice">{t("clinic.payroll.pendingOvertime", { count: pendingOvertime })}</Alert>}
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
