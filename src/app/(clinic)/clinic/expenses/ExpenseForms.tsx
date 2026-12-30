"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { listExpenses } from "@/lib/dal/clinic/money";
import { formatDate, today } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { addExpenseAction, voidExpenseAction } from "../actions";
import type { Failure } from "../result";
import { Check, MoneyInput, ReasonField } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Records } from "../../_ui/lists";
import { Dialog, Refusal } from "../../_ui/parts";
import { create, danger, neutral, primary } from "../../_ui/styles";

export function ExpenseButton({ categories, vendors }: { categories: string[]; vendors: string[] }) {
  const t = useTranslations();
  const blank = { day: today(), category: "", vendor: "", description: "", amount: null as number | null, paidBy: "", fromDrawer: false };
  const [form, setForm] = useState<typeof blank | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <>
      <button type="button" className={create} onClick={() => { setFailure(null); setForm(blank); }}><Icon name="plus" size={18} /> {t("clinic.expense.new")}</button>
      {form && (
        <Dialog
          title={t("clinic.expense.new")} onClose={() => setForm(null)}
          footer={<><button type="button" className={neutral} onClick={() => setForm(null)}>{t("common.cancel")}</button><button type="button" className={primary} disabled={busy || !form.amount || !form.category.trim()} onClick={() => start(async () => { const r = await addExpenseAction({ ...form, amount: form.amount ?? 0 }); if (r.ok) setForm(null); else setFailure(r); })}>{t("common.save")}</button></>}
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label={t("common.date")} required><input type="date" max={today()} value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} className={inputClass} /></Field>
            <Field label={t("clinic.checkout.amount")} required><MoneyInput value={form.amount} label={t("clinic.checkout.amount")} onChange={(amount) => setForm({ ...form, amount })} /></Field>
            <Field label={t("clinic.drawer.category")} required><input value={form.category} list="expense-categories" maxLength={80} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputClass} /></Field>
            <Field label={t("clinic.expense.vendor")}><input value={form.vendor} list="expense-vendors" maxLength={120} onChange={(e) => setForm({ ...form, vendor: e.target.value })} className={inputClass} /></Field>
            <datalist id="expense-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            <datalist id="expense-vendors">{vendors.map((c) => <option key={c} value={c} />)}</datalist>
            <div className="col-span-2"><Field label={t("clinic.expense.what")}><input value={form.description} maxLength={500} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputClass} /></Field></div>
            <div className="col-span-2">
              <Check checked={form.fromDrawer} onChange={(fromDrawer) => setForm({ ...form, fromDrawer })}>{t("clinic.expense.fromDrawer")}</Check>
              {!form.fromDrawer && <Field label={t("clinic.expense.paidBy")}><input value={form.paidBy} maxLength={40} onChange={(e) => setForm({ ...form, paidBy: e.target.value })} className={inputClass} /></Field>}
            </div>
            <div className="col-span-2"><Refusal failure={failure} /></div>
          </div>
        </Dialog>
      )}
    </>
  );
}

type Expense = Awaited<ReturnType<typeof listExpenses>>["rows"][number];

/** The list. A row opens what is known about it, and there it can be voided. */
export function ExpenseRows({ rows, total }: { rows: Expense[]; total: number }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [open, setOpen] = useState<{ row: Expense; at: { x: number; y: number } } | null>(null);
  const paid = (e: Expense) => (e.fromDrawer ? t("clinic.expense.drawer") : e.paidBy);
  return (
    <>
      <Records
        columns={[{ label: t("clinic.drawer.category") }, { label: t("common.date") }, { label: t("clinic.expense.vendor") }, { label: t("clinic.expense.what") }, { label: t("clinic.expense.paidBy") }, { label: t("clinic.checkout.amount"), end: true }]}
        rows={rows.map((e) => ({
          key: e.id, faint: e.voidedAt != null, onOpen: (at) => setOpen({ row: e, at }),
          cells: [
            e.category, <span key="d" className="tabular">{formatDate(e.day, locale)}</span>, e.vendor, e.voidedAt ? t("clinic.expense.voided", { reason: e.voidReason ?? "" }) : e.description, paid(e),
            <span key="a" className={`tabular ${e.voidedAt ? "line-through" : ""}`}>{formatMoney(e.amount)}</span>,
          ],
        }))}
        empty={t("clinic.expense.none")}
        foot={[t("common.total"), "", "", "", "", <span key="s" className="tabular">{formatMoney(total)}</span>]}
      />
      {open && <Detail expense={open.row} paid={paid(open.row)} at={open.at} onClose={() => setOpen(null)} />}
    </>
  );
}

function Detail({ expense: e, paid, at, onClose }: { expense: Expense; paid: string | null; at: { x: number; y: number }; onClose: () => void }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const facts = [
    [t("common.date"), formatDate(e.day, locale)], [t("clinic.checkout.amount"), formatMoney(e.amount)], [t("clinic.expense.vendor"), e.vendor], [t("clinic.expense.what"), e.description],
    [t("clinic.expense.paidBy"), paid], [t("clinic.expense.by"), e.by],
  ].filter(([, value]) => value);
  return (
    <Dialog
      title={e.category} at={at} onClose={onClose}
      footer={e.voidedAt ? undefined : voiding ? (
        <>
          <button type="button" className={neutral} onClick={() => setVoiding(false)}>{t("common.back")}</button>
          <button type="button" className={danger} disabled={busy || !reason.trim()} onClick={() => start(async () => { const r = await voidExpenseAction({ id: e.id, reason }); if (r.ok) onClose(); else setFailure(r); })}>{t("clinic.expense.void")}</button>
        </>
      ) : <button type="button" className={danger} onClick={() => setVoiding(true)}>{t("clinic.expense.void")}</button>}
    >
      {voiding ? (
        <div className="flex flex-col gap-3"><p className="text-sm">{t("clinic.expense.voidTitle")}</p><ReasonField value={reason} onChange={setReason} /><Refusal failure={failure} /></div>
      ) : (
        <dl className="flex flex-col gap-2 text-sm">
          {facts.map(([label, value]) => <div key={label} className="flex justify-between gap-4"><dt className="shrink-0 text-muted">{label}</dt><dd className="tabular text-right">{value}</dd></div>)}
          {e.voidedAt && <p className="text-critical">{t("clinic.expense.voided", { reason: e.voidReason ?? "" })}</p>}
        </dl>
      )}
    </Dialog>
  );
}
