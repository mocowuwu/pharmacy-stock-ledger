"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { Tender } from "@/lib/clinic/enums";
import type { readDrawer } from "@/lib/dal/clinic/money";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { cashMoveAction, undoCashMoveAction, undoDrawerCountAction } from "../actions";
import type { Failure } from "../result";
import { MoneyInput, Radios } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Records } from "../../_ui/lists";
import { Dialog, Refusal } from "../../_ui/parts";
import { create, danger, neutral, primary } from "../../_ui/styles";
import { tenderLabel } from "../../_ui/tender";

type Drawer = Awaited<ReturnType<typeof readDrawer>>;
type Count = Drawer["counts"][number];
type Entry = Drawer["entries"][number];
type At = { x: number; y: number };

/** Balanced, over or short, in words as well as in colour. */
export function Difference({ off }: { off: number }) {
  const t = useTranslations();
  return <span className={`tabular ${off < 0 ? "text-critical" : off > 0 ? "text-warning-ink" : "text-accent"}`}>{t(off === 0 ? "clinic.drawer.balanced" : off > 0 ? "clinic.drawer.over" : "clinic.drawer.short", { amount: formatMoney(Math.abs(off)) })}</span>;
}

export function Counts({ rows, undo }: { rows: Count[]; undo: string | null }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [open, setOpen] = useState<{ row: Count; at: At } | null>(null);
  return (
    <>
      <Records
        columns={[{ label: t("common.date") }, { label: t("clinic.report.col.employee") }, { label: t("clinic.drawer.starting"), end: true }, { label: t("clinic.drawer.expected"), end: true }, { label: t("clinic.drawer.counted"), end: true }, { label: t("common.status") }]}
        rows={rows.map((c) => ({
          key: c.id, faint: c.voidedAt != null, onOpen: (at) => setOpen({ row: c, at }),
          cells: [
            <span key="d" className="tabular">{formatDateTime(c.toAt, locale)}</span>, c.by, <span key="s" className="tabular">{formatMoney(c.starting)}</span>, <span key="e" className="tabular">{formatMoney(c.expected)}</span>,
            <span key="c" className="tabular">{formatMoney(c.counted)}</span>, c.voidedAt ? t("clinic.drawer.undone") : <Difference key="o" off={c.counted - c.expected} />,
          ],
        }))}
        empty={t("clinic.drawer.noCounts")}
      />
      {open && (
        <Entered title={formatDateTime(open.row.toAt, locale)} at={open.at} onClose={() => setOpen(null)} undo={open.row.id === undo ? () => undoDrawerCountAction(open.row.id) : null}>
          <Facts
            rows={[
              [t("clinic.report.col.employee"), open.row.by], [t("clinic.drawer.from"), formatDateTime(open.row.fromAt, locale)], [t("clinic.drawer.starting"), formatMoney(open.row.starting)],
              [t("clinic.drawer.expected"), formatMoney(open.row.expected)], [t("clinic.drawer.counted"), formatMoney(open.row.counted)],
              ...open.row.nonCash.map((n): [string, string] => [tenderLabel(t, n.tender as Tender, n.name), formatMoney(n.amount)]), [t("clinic.clock.comment"), open.row.comment],
            ]}
          />
        </Entered>
      )}
    </>
  );
}

/** Petty cash, or cash taken to the bank. */
export function Entries({ rows, mayVoid }: { rows: Entry[]; mayVoid: boolean }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [open, setOpen] = useState<{ row: Entry; at: At } | null>(null);
  const money = (e: Entry) => `${e.amount < 0 ? "−" : ""}${formatMoney(Math.abs(e.amount))}`;
  const what = (e: Entry) => e.category ?? t("clinic.drawer.toBank");
  return (
    <>
      <Records
        columns={[{ label: t("clinic.drawer.category") }, { label: t("common.date") }, { label: t("clinic.report.col.employee") }, { label: t("clinic.clock.comment") }, { label: t("clinic.checkout.amount"), end: true }]}
        rows={rows.map((e) => ({
          key: e.id, faint: e.voidedAt != null, onOpen: (at) => setOpen({ row: e, at }),
          cells: [what(e), <span key="d" className="tabular">{formatDateTime(e.createdAt, locale)}</span>, e.by, e.voidedAt ? t("clinic.drawer.undone") : e.comment, <span key="a" className={`tabular ${e.voidedAt ? "line-through" : e.amount < 0 ? "text-critical" : ""}`}>{money(e)}</span>],
        }))}
        empty={t("clinic.drawer.noEntries")}
      />
      {open && (
        <Entered title={what(open.row)} at={open.at} onClose={() => setOpen(null)} undo={mayVoid && !open.row.voidedAt ? () => undoCashMoveAction(open.row.id) : null}>
          <Facts rows={[[t("clinic.checkout.amount"), money(open.row)], [t("common.date"), formatDateTime(open.row.createdAt, locale)], [t("clinic.report.col.employee"), open.row.by], [t("clinic.clock.comment"), open.row.comment]]} />
        </Entered>
      )}
    </>
  );
}

function Facts({ rows }: { rows: Array<[string, string | null]> }) {
  return <dl className="flex flex-col gap-2 text-sm">{rows.filter(([, v]) => v).map(([label, value]) => <div key={label} className="flex justify-between gap-4"><dt className="shrink-0 text-muted">{label}</dt><dd className="tabular text-right">{value}</dd></div>)}</dl>;
}

/** What was entered, and a way to undo it: two presses, the first says what the second will do. */
function Entered({ title, at, undo, onClose, children }: { title: string; at: At; undo: (() => Promise<{ ok: true } | Failure>) | null; onClose: () => void; children: React.ReactNode }) {
  const t = useTranslations();
  const [sure, setSure] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <Dialog
      title={title} at={at} onClose={onClose}
      footer={undo && <button type="button" className={danger} disabled={busy} onClick={() => (sure ? start(async () => { const r = await undo(); if (r.ok) onClose(); else setFailure(r); }) : setSure(true))}>{t(sure ? "clinic.drawer.undoSure" : "clinic.drawer.undo")}</button>}
    >
      {children}
      <Refusal failure={failure} />
    </Dialog>
  );
}

export function NewEntry({ kind, categories }: { kind: "petty" | "drop"; categories: string[] }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [out, setOut] = useState(true);
  const [amount, setAmount] = useState<number | null>(null);
  const [category, setCategory] = useState("");
  const [comment, setComment] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const title = t(kind === "petty" ? "clinic.drawer.newPetty" : "clinic.drawer.newDrop");
  const save = () =>
    start(async () => {
      const r = await cashMoveAction({ kind, out: kind === "drop" || out, amount: amount ?? 0, category, comment });
      setFailure(r.ok ? null : r);
      if (r.ok) { setAmount(null); setComment(""); setCategory(""); setOpen(false); }
    });
  return (
    <>
      <button type="button" className={create} onClick={() => { setFailure(null); setOpen(true); }}><Icon name="plus" size={18} /> {title}</button>
      {open && (
        <Dialog
          title={title} onClose={() => setOpen(false)}
          footer={
            <>
              <button type="button" className={neutral} onClick={() => setOpen(false)}>{t("common.cancel")}</button>
              <button type="button" className={primary} disabled={busy || !amount || (kind === "petty" && !category.trim())} onClick={save}>{t("common.save")}</button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {kind === "petty" && <Radios inline label={t("clinic.drawer.direction")} value={out ? "out" : "in"} options={[{ value: "out", label: t("clinic.drawer.takenOut") }, { value: "in", label: t("clinic.drawer.putIn") }]} onChange={(v) => setOut(v === "out")} />}
            {kind === "petty" && (
              <Field label={t("clinic.drawer.category")} required>
                <input value={category} list="petty-categories" maxLength={80} onChange={(e) => setCategory(e.target.value)} className={inputClass} />
                <datalist id="petty-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
              </Field>
            )}
            <Field label={t("clinic.checkout.amount")} required><MoneyInput value={amount} label={t("clinic.checkout.amount")} onChange={setAmount} /></Field>
            <Field label={t("clinic.clock.comment")}><input value={comment} maxLength={300} onChange={(e) => setComment(e.target.value)} className={inputClass} /></Field>
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
