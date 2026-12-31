"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../result";
import { cancelCountAction, postCountAction, saveCountAction } from "../../../stock-actions";
import { Alert, filled, inputBase } from "../../../../_ui/form";
import { Records } from "../../../../_ui/lists";
import { Dialog, Refusal, SaveBar, Strip } from "../../../../_ui/parts";
import { danger, neutral, plain, primary } from "../../../../_ui/styles";

type Line = { id: string; itemId: string; name: string; code: string; unit: string; expected: number; counted: number | null; reason: string; lot: string; expiry: string; state: string };
const SHOW = ["all", "left", "different"] as const;

/**
 * The shelf is counted on paper first and typed in at one sitting, so the sheet
 * is saved as a whole. An empty box is "not counted yet", which is not the same
 * as a counted zero.
 */
export function Sheet({ id, open, canPost, canOpenItem, lines, paper, facts }: {
  id: string; open: boolean; canPost: boolean; canOpenItem: boolean; lines: Line[]; paper: { title: string; under: string }; facts: string;
}) {
  const t = useTranslations();
  const [typed, setTyped] = useState<Record<string, { qty: string; reason: string }>>({});
  const [text, setText] = useState("");
  const [show, setShow] = useState<(typeof SHOW)[number]>("all");
  const [asking, setAsking] = useState<"post" | "cancel" | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const now = lines.map((l) => {
    const { qty, reason } = typed[l.id] ?? { qty: l.counted == null ? "" : String(l.counted), reason: l.reason };
    const counted = qty === "" ? null : Number(qty);
    return { ...l, qty, why: reason, now: counted, off: counted == null ? null : counted - l.expected, changed: counted !== l.counted || reason.trim() !== l.reason };
  });
  const set = (l: (typeof now)[number], change: Partial<{ qty: string; reason: string }>) => { setDone(null); setTyped({ ...typed, [l.id]: { qty: l.qty, reason: l.why, ...change } }); };
  const [counted, different, changed] = [now.filter((l) => l.now != null), now.filter((l) => l.off), now.filter((l) => l.changed)];
  const unexplained = different.filter((l) => !l.why.trim()).length;
  const words = text.toLowerCase().split(/\s+/u).filter(Boolean);
  const seen = now.filter((l) => (show === "all" || (show === "left" ? l.now == null : Boolean(l.off))) && words.every((w) => `${l.name} ${l.code} ${l.lot}`.toLowerCase().includes(w)));

  const run = (then: "save" | "post" | "cancel") => start(async () => {
    if (then !== "cancel" && changed.length > 0) {
      const saved = await saveCountAction(changed.map((l) => ({ lineId: l.id, countedQty: l.now, reason: l.why.trim() || null })));
      if (!saved.ok) { setFailure(saved); return setAsking(null); }
      setTyped({});
    }
    if (then === "save") { setFailure(null); return setDone(t("counts.lineSaved")); }
    const r = then === "post" ? await postCountAction(id) : await cancelCountAction(id);
    setAsking(null);
    setFailure(r.ok ? null : r);
    if (r.ok) setDone(then === "post" ? t("counts.posted", { count: (r.data as { adjusted: number }).adjusted }) : t("counts.cancelled"));
  });

  return (
    <>
      <Strip end={<button type="button" className={plain} onClick={() => window.print()}>{t("counts.print")}</button>}>
        <input value={text} onChange={(e) => setText(e.target.value)} inputMode="search" placeholder={t("clinic.product.search")} aria-label={t("clinic.product.search")} className={`${filled} w-full sm:w-64`} />
        <select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label={t("common.status")} className={filled}>
          {SHOW.map((s) => <option key={s} value={s}>{t(`clinic.stock.sheet.${s}`)}</option>)}
        </select>
        <span className="tabular text-sm text-muted">{t("counts.progress", { counted: counted.length, total: lines.length })}{different.length > 0 && <span className="text-warning-ink"> · {t("counts.variances", { count: different.length })}</span>}</span>
      </Strip>
      <div className="px-0 pt-3 pb-6 sm:px-6 print:hidden">
        <p className="px-4 text-sm text-muted sm:px-0">{facts}</p>
        {open && <p className="px-4 pb-2 text-sm text-muted sm:px-0">{t("counts.printHint")}</p>}
        {done && <div role="status" className="py-2"><Alert tone="notice">{done}</Alert></div>}
        <Records
          columns={[{ label: t("receive.item") }, { label: t("dispose.batch") }, { label: t("counts.expected"), end: true }, { label: t("counts.counted"), end: true }, { label: t("counts.variance"), end: true }, { label: t("counts.reason") }]}
          rows={seen.map((l) => ({
            key: l.id, href: !open && canOpenItem ? `/clinic/products/${l.itemId}` : undefined,
            cells: [
              <span key="n">{l.name} <span className="text-xs text-muted">{l.code}</span></span>, <span key="b">{l.lot} <span className="text-muted">{l.expiry}{l.state && ` · ${l.state}`}</span></span>,
              <span key="e" className="tabular">{l.expected} {l.unit}</span>,
              open ? (
                <input key="q" value={l.qty} onChange={(e) => set(l, { qty: e.target.value.replace(/\D/gu, "").slice(0, 7) })} inputMode="numeric" placeholder="–" aria-label={`${t("counts.counted")}: ${l.name}, ${l.lot}`} className={`${inputBase} tabular w-24 text-right`} />
              ) : <span key="q" className="tabular">{l.now ?? "–"}</span>,
              <span key="v" className={`tabular ${l.off ? (l.off < 0 ? "text-critical" : "text-warning-ink") : "text-muted"}`}>{l.off == null ? "–" : `${l.off > 0 ? "+" : ""}${l.off}`}</span>,
              open && (l.off || l.why) ? (
                <input key="r" value={l.why} onChange={(e) => set(l, { reason: e.target.value })} maxLength={300} placeholder={t("counts.reasonPlaceholder")} aria-label={`${t("counts.reason")}: ${l.name}, ${l.lot}`} aria-invalid={Boolean(l.off) && !l.why.trim()} className={`${inputBase} w-full min-w-40`} />
              ) : l.why,
            ],
          }))}
          empty={t("clinic.checkout.noMatch")}
        />
        <div className="px-4 pt-3 sm:px-0"><Refusal failure={failure} /></div>
        {open && (
          <SaveBar>
            <button type="button" className={`${plain} text-critical! max-sm:order-last`} disabled={busy} onClick={() => setAsking("cancel")}>{t("counts.cancel")}</button>
            <span className="flex-1 max-sm:hidden" />
            <button type="button" className={neutral} disabled={busy || changed.length === 0} onClick={() => run("save")}>{t("counts.saveLine")}</button>
            {canPost && <button type="button" className={primary} disabled={busy || counted.length === 0 || unexplained > 0} onClick={() => setAsking("post")}>{t("counts.post")}</button>}
          </SaveBar>
        )}
        {open && unexplained > 0 && <p className="px-4 text-right text-sm text-warning-ink sm:px-0">{t("counts.explainFirst")}</p>}
      </div>

      <div className="hidden print:block">
        <h1 className="text-lg">{paper.title}</h1>
        <p className="mb-3 text-sm">{paper.under}</p>
        <table className="report-table w-full text-sm">
          <thead><tr className="border-b border-black text-left">{[t("receive.item"), t("receive.lot"), t("receive.expiry"), t("counts.counted")].map((h) => <th key={h} className="py-1.5 pr-3 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-b border-rule">
                <td className="py-1.5 pr-3">{l.name} <span className="text-xs">{l.code}</span></td><td className="py-1.5 pr-3">{l.lot}</td><td className="tabular py-1.5 pr-3">{l.expiry}</td>
                <td className="py-1.5"><span className="inline-block h-6 w-24 border border-black" /> {l.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {asking && (
        <Dialog
          title={t(asking === "post" ? "counts.post" : "counts.cancel")} onClose={() => setAsking(null)}
          footer={<><button type="button" className={neutral} onClick={() => setAsking(null)}>{t("common.back")}</button><button type="button" className={asking === "post" ? primary : danger} disabled={busy} onClick={() => run(asking)}>{t(asking === "post" ? "counts.post" : "counts.cancel")}</button></>}
        >
          <p className="text-sm">{t(asking === "post" ? "counts.postHint" : "clinic.stock.cancelCount")}</p>
          {asking === "post" && <p className="tabular mt-2 text-sm text-muted">{t("counts.progress", { counted: counted.length, total: lines.length })} · {t("counts.variances", { count: different.length })}</p>}
        </Dialog>
      )}
    </>
  );
}
