"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatExpiry } from "@/lib/format/date";
import type { ToSend } from "@/lib/dal/transfers";
import type { Failure } from "../../../result";
import { findToSendAction, sendTransferAction } from "../../../stock-actions";
import { Combo } from "../../../../_ui/Combo";
import { Field, inputBase, inputClass } from "../../../../_ui/form";
import { Icon } from "../../../../_ui/icons";
import { Panel, Refusal, SaveBar } from "../../../../_ui/parts";
import { column, iconButton, plain, primary } from "../../../../_ui/styles";

/** Each batch is chosen by hand: what goes into the box has a lot number on it, and that is the one that has to be written down. */
export function SendForm({ from, to }: { from: string; to: Array<{ id: string; name: string }> }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const router = useRouter();
  const [items, setItems] = useState<ToSend[]>([]);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [target, setTarget] = useState(to.length === 1 ? to[0].id : "");
  const [notes, setNotes] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const lines = items.flatMap((item) => item.batches).map((b) => ({ batchId: b.id, qty: Number(qty[b.id] || 0), over: Number(qty[b.id] || 0) > b.qty })).filter((l) => l.qty > 0);
  const send = () => start(async () => {
    const r = await sendTransferAction({ toBranchId: target, lines: lines.map(({ batchId, qty: n }) => ({ batchId, qty: n })), notes: notes.trim() || null });
    if (r.ok) router.replace(`/clinic/products/transfers/${r.data.id}`);
    else setFailure(r);
  });
  if (to.length === 0) return <p className="px-4 py-10 text-center text-sm text-muted">{t("transfers.nowhere")}</p>;
  return (
    <div className={column}>
      <Panel title={t("transfers.where")}>
        <div className="grid gap-4 px-5 pt-1 pb-5 sm:grid-cols-2">
          <Field label={t("transfers.from")}><input value={from} readOnly className={`${inputClass} text-muted`} /></Field>
          <Field label={t("transfers.to")} required>
            <select value={target} onChange={(e) => setTarget(e.target.value)} className={inputClass}>
              {to.length > 1 && <option value="">{t("clinic.stock.choose")}</option>}
              {to.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
        </div>
      </Panel>
      <Panel title={t("transfers.what")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
          <Combo
            label={t("transfers.add")} placeholder={t("transfers.add")}
            find={async (text) => {
              const r = await findToSendAction(text);
              if (!r.ok) return [];
              return r.data.map((p) => ({ id: p.id, name: p.name, note: p.code, end: `${p.batches.reduce((sum, b) => sum + b.qty, 0)} ${p.unit}`, disabled: items.some((i) => i.id === p.id), item: p }));
            }}
            onPick={(c) => setItems([...items, (c as typeof c & { item: ToSend }).item])}
          />
          {items.length === 0 && <p className="text-sm text-muted">{t("transfers.addHint")}</p>}
          {items.map((item) => (
            <section key={item.id} aria-label={item.name} className="rounded-sm border border-line">
              <div className="flex items-center justify-between gap-2 border-b border-rule bg-strip pl-3">
                <p className="min-w-0 truncate py-2 text-sm font-medium">{item.name} <span className="font-normal text-muted">{item.code}</span></p>
                <button type="button" className={iconButton} aria-label={t("transfers.leaveOut", { name: item.name })} title={t("transfers.leaveOut", { name: item.name })} onClick={() => { setItems(items.filter((i) => i.id !== item.id)); setQty(Object.fromEntries(Object.entries(qty).filter(([id]) => !item.batches.some((b) => b.id === id)))); }}><Icon name="close" size={16} /></button>
              </div>
              <ul className="divide-y divide-rule px-3">
                {item.batches.map((b) => {
                  const over = Number(qty[b.id] || 0) > b.qty;
                  return (
                    <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
                      <span className="min-w-0">{b.lotNumber ?? t("stock.legacyLot")} <span className="tabular text-muted">· {formatExpiry(b.expiryDate, locale)}</span></span>
                      <span className="flex items-center gap-2">
                        <input value={qty[b.id] ?? ""} onChange={(e) => setQty({ ...qty, [b.id]: e.target.value.replace(/\D/gu, "").slice(0, 7) })} inputMode="numeric" placeholder="0" aria-label={`${t("common.quantity")}: ${item.name}, ${b.lotNumber ?? t("stock.legacyLot")}`} aria-invalid={over} className={`${inputBase} tabular w-24 text-right`} />
                        <button type="button" className={`${plain} tabular`} onClick={() => setQty({ ...qty, [b.id]: String(b.qty) })}>{t("transfers.of", { count: b.qty, unit: item.unit })}</button>
                      </span>
                      {over && <span role="alert" className="w-full text-right text-xs text-critical">{t("sell.exceedsStock", { qty: b.qty, unit: item.unit })}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <Field label={t("dispose.notes")}><input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} className={inputClass} /></Field>
        </div>
      </Panel>
      <Refusal failure={failure} />
      <SaveBar>
        <span className="min-w-0 flex-1 text-sm text-muted">{t("transfers.atOnce")}</span>
        <button type="button" className={primary} disabled={busy || !target || lines.length === 0 || lines.some((l) => l.over)} onClick={send}>{t("transfers.send")}</button>
      </SaveBar>
    </div>
  );
}
