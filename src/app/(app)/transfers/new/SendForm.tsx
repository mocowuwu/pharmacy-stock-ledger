"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Alert, Card, Field, buttonGhost, buttonPrimary, inputBase, inputClass } from "@/components/ui";
import type { ToSend } from "@/lib/dal/transfers";
import { formatExpiry } from "@/lib/format/date";
import { findToSendAction, sendTransferAction } from "../actions";

/** Each batch is chosen by hand: the box has a lot number on it, and that is the one that has to be written down. */
export function SendForm({ from, to }: { from: string; to: Array<{ id: string; name: string }> }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const router = useRouter();
  const [items, setItems] = useState<ToSend[]>([]);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [target, setTarget] = useState(to.length === 1 ? to[0].id : "");
  const [notes, setNotes] = useState("");
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ text: string; hits: ToSend[] } | null>(null);
  const [failure, setFailure] = useState<{ error: string; detail?: Record<string, string | number> } | null>(null);
  const [busy, start] = useTransition();
  const said = useRef<HTMLDivElement>(null);

  const wanted = text.trim();
  useEffect(() => {
    if (wanted.length < 2) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const r = await findToSendAction(wanted);
      if (!stale) setFound({ text: wanted, hits: r.ok ? r.data : [] });
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [wanted]);
  useEffect(() => { if (failure) said.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [failure]);

  const hits = found && found.text === wanted ? found.hits.filter((h) => !items.some((i) => i.id === h.id)) : null;
  const lines = items.flatMap((item) => item.batches).map((b) => ({ batchId: b.id, qty: Number(qty[b.id] || 0), over: Number(qty[b.id] || 0) > b.qty })).filter((l) => l.qty > 0);
  const add = (item: ToSend) => { setItems([...items, item]); setText(""); };
  const leaveOut = (item: ToSend) => {
    setItems(items.filter((i) => i.id !== item.id));
    setQty(Object.fromEntries(Object.entries(qty).filter(([id]) => !item.batches.some((b) => b.id === id))));
  };
  const send = () => start(async () => {
    const r = await sendTransferAction({ toBranchId: target, lines: lines.map(({ batchId, qty: n }) => ({ batchId, qty: n })), notes: notes.trim() || null });
    if (r.ok) router.replace(`/transfers/${r.data.id}`);
    else setFailure(r);
  });

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      {failure && <div ref={said}><Alert>{t(failure.error, failure.detail)}</Alert></div>}
      <Card className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label={t("transfers.from")}><input value={from} readOnly className={`${inputClass} text-muted`} /></Field>
        <Field label={t("transfers.to")} required>
          <select value={target} onChange={(e) => setTarget(e.target.value)} className={inputClass}>
            {to.length > 1 && <option value="">{t("clinic.stock.choose")}</option>}
            {to.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </Field>
      </Card>
      <Card className="flex flex-col gap-4 p-5">
        <Field label={t("transfers.what")}>
          <input
            type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("transfers.add")} className={inputClass} autoComplete="off"
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (hits?.length === 1) add(hits[0]); } }}
          />
        </Field>
        {wanted.length >= 2 && hits && (
          <ul className="-mt-2 divide-y divide-rule rounded-xl border border-rule">
            {hits.map((h) => (
              <li key={h.id}>
                <button type="button" onClick={() => add(h)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-sm hover:bg-surface-2">
                  <span className="min-w-0"><span className="block font-medium">{h.name}</span><span className="block font-mono text-xs text-muted">{h.code}</span></span>
                  <span className="tabular shrink-0 text-muted">{h.batches.reduce((sum, b) => sum + b.qty, 0)} {h.unit}</span>
                </button>
              </li>
            ))}
            {hits.length === 0 && <li className="px-3.5 py-3 text-sm text-muted">{t("transfers.notFound")}</li>}
          </ul>
        )}
        {items.length === 0 && <p className="text-sm text-muted">{t("transfers.addHint")}</p>}
        {items.map((item) => (
          <section key={item.id} aria-label={item.name} className="rounded-xl border border-rule">
            <div className="flex items-center justify-between gap-2 border-b border-rule pl-3.5">
              <p className="min-w-0 py-2 text-sm font-medium">{item.name} <span className="font-mono text-xs font-normal text-muted">{item.code}</span></p>
              <button type="button" className={`${buttonGhost} min-h-11 shrink-0`} aria-label={t("transfers.leaveOut", { name: item.name })} onClick={() => leaveOut(item)}>✕</button>
            </div>
            <ul className="divide-y divide-rule px-3.5">
              {item.batches.map((b) => {
                const over = Number(qty[b.id] || 0) > b.qty;
                return (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
                    <span className="min-w-0">{b.lotNumber ?? t("stock.legacyLot")} <span className="tabular text-muted">· {formatExpiry(b.expiryDate, locale)}</span></span>
                    <span className="flex items-center gap-1">
                      <input
                        value={qty[b.id] ?? ""} onChange={(e) => setQty({ ...qty, [b.id]: e.target.value.replace(/\D/gu, "").slice(0, 7) })} inputMode="numeric" placeholder="0"
                        aria-label={`${t("common.quantity")}: ${item.name}, ${b.lotNumber ?? t("stock.legacyLot")}`} aria-invalid={over} className={`${inputBase} tabular w-24 text-right ${over ? "border-critical" : ""}`}
                      />
                      <button type="button" className={`${buttonGhost} tabular min-h-11`} onClick={() => setQty({ ...qty, [b.id]: String(b.qty) })}>{t("transfers.of", { count: b.qty, unit: item.unit })}</button>
                    </span>
                    {over && <span role="alert" className="w-full text-right text-xs text-critical">{t("sell.exceedsStock", { qty: b.qty, unit: item.unit })}</span>}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <Field label={t("dispose.notes")}><input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} className={inputClass} /></Field>
      </Card>
      <div className="sticky bottom-0 z-10 -mx-1 flex justify-end bg-background/95 px-1 py-3">
        <button type="button" className={`${buttonPrimary} min-h-11 max-sm:w-full`} disabled={busy || !target || lines.length === 0 || lines.some((l) => l.over)} onClick={send}>{t("transfers.send")}</button>
      </div>
    </div>
  );
}
