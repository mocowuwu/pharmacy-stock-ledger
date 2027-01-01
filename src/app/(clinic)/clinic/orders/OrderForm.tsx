"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatMoney } from "@/lib/format/money";
import { saveOrderAction } from "../actions";
import type { Failure } from "../result";
import { CountInput, MoneyInput } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Panel, Refusal, SaveBar } from "../../_ui/parts";
import { iconButton, neutral, primary } from "../../_ui/styles";
import { going } from "../../_ui/trail";
import { ItemSearch } from "./ItemSearch";

export type OrderDraft = {
  id: string | null; supplierId: string; dueOn: string | null; shipping: number; comment: string | null;
  lines: Array<{ itemId: string; name: string; unit: string; qty: number; unitCost: number }>;
};

export function OrderForm({ initial, suppliers }: { initial: OrderDraft; suppliers: Array<{ id: string; name: string }> }) {
  const t = useTranslations();
  const router = useRouter();
  const [order, setOrder] = useState(initial);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<OrderDraft>) => setOrder((o) => ({ ...o, ...change }));
  const line = (id: string, change: Partial<OrderDraft["lines"][number]>) => set({ lines: order.lines.map((l) => (l.itemId === id ? { ...l, ...change } : l)) });
  const total = order.lines.reduce((sum, l) => sum + l.qty * l.unitCost, order.shipping);
  const back = order.id ? `/clinic/orders/${order.id}` : "/clinic/orders";
  return (
    <>
      <Panel title={t("clinic.product.details")}>
        <div className="grid grid-cols-1 gap-4 px-5 pt-1 pb-5 sm:grid-cols-2">
          <Field label={t("clinic.order.supplier")} required>
            <select value={order.supplierId} onChange={(e) => set({ supplierId: e.target.value })} className={inputClass}>
              <option value="">{t("clinic.order.pickSupplier")}</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label={t("clinic.order.dueOn")}><input type="date" value={order.dueOn ?? ""} onChange={(e) => set({ dueOn: e.target.value || null })} className={inputClass} /></Field>
          <Field label={t("clinic.order.shipping")}><MoneyInput value={order.shipping || null} label={t("clinic.order.shipping")} onChange={(v) => set({ shipping: v ?? 0 })} /></Field>
          <Field label={t("clinic.order.comment")}><input value={order.comment ?? ""} maxLength={500} onChange={(e) => set({ comment: e.target.value })} className={inputClass} /></Field>
        </div>
      </Panel>
      <Panel title={t("clinic.order.items")}>
        <div className="px-5 pt-1 pb-5">
          <ItemSearch onPick={(i) => setOrder((o) => (o.lines.some((l) => l.itemId === i.id) ? o : { ...o, lines: [...o.lines, { itemId: i.id, name: i.name, unit: i.unit, qty: 1, unitCost: i.unitCost }] }))} />
          <ul className="mt-2 divide-y divide-rule">
            {order.lines.map((l) => (
              <li key={l.itemId} className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1.5 py-2.5 text-sm sm:grid-cols-[1fr_9rem_9rem_7rem_auto]">
                <span>{l.name}</span>
                <button type="button" className={`${iconButton} sm:order-last`} aria-label={t("clinic.checkout.remove", { name: l.name })} onClick={() => set({ lines: order.lines.filter((x) => x !== l) })}><Icon name="trash" size={18} /></button>
                <span className="col-span-2 grid grid-cols-[1fr_1fr_auto] items-center gap-2 sm:contents">
                  <span className="flex items-center gap-1.5">
                    <CountInput value={l.qty} min={1} max={99999} className="w-20" label={`${t("common.quantity")}: ${l.name}`} onChange={(qty) => line(l.itemId, { qty })} /><span className="truncate text-muted">{l.unit}</span>
                  </span>
                  <MoneyInput value={l.unitCost || null} label={`${t("clinic.order.unitCost")}: ${l.name}`} onChange={(v) => line(l.itemId, { unitCost: v ?? 0 })} />
                  <span className="tabular text-right">{formatMoney(l.qty * l.unitCost)}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="tabular mt-3 flex justify-between border-t border-rule pt-3 font-medium"><span>{t("common.total")}</span>{formatMoney(total)}</p>
        </div>
      </Panel>
      <SaveBar>
        {failure && <div className="w-full"><Refusal failure={failure} /></div>}
        <button type="button" className={neutral} onClick={() => { going(back); router.push(back); }}>{t("common.cancel")}</button>
        <button
          type="button" className={primary} disabled={busy}
          onClick={() => start(async () => {
            const r = await saveOrderAction({ ...order, lines: order.lines.map(({ itemId, qty, unitCost }) => ({ itemId, qty, unitCost })) });
            if (r.ok) router.push(`/clinic/orders/${r.data}`);
            else setFailure(r);
          })}
        >
          {t("common.save")}
        </button>
      </SaveBar>
    </>
  );
}
