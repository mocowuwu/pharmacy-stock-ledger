"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { itemsToOrder } from "@/lib/dal/clinic/orders";
import { formatDate } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { itemOrderingAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, CountInput } from "../../../_ui/fields";
import { Records, Tick } from "../../../_ui/lists";
import { Dialog, Refusal } from "../../../_ui/parts";
import { neutral, primary } from "../../../_ui/styles";
import { groupBy } from "@/lib/format/group";

type Row = Awaited<ReturnType<typeof itemsToOrder>>[number];

/** What is low, who it last came from, and one press to an order for each supplier. */
export function ToOrder({ rows, today }: { rows: Row[]; today: string }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const router = useRouter();
  const ready = (r: Row) => r.auto && !r.held && r.onOrder === 0;
  const [picked, setPicked] = useState<string[]>(() => rows.filter(ready).map((r) => r.id));
  const [qty, setQty] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<{ row: Row; at: { x: number; y: number } } | null>(null);
  const groups = [...groupBy(rows, (r) => r.supplierId ?? "")].map(([id, list]) => ({ id, name: list[0].supplierName ?? t("clinic.order.noSupplier"), list }));
  if (rows.length === 0) return <p className="px-5 py-10 text-center text-sm text-muted italic">{t("clinic.order.enough")}</p>;
  return (
    <>
      {groups.map((g) => {
        const chosen = g.list.filter((r) => picked.includes(r.id));
        const items = chosen.map((r) => `${r.id}:${qty[r.id] ?? r.qty}`).join(",");
        return (
          <section key={g.id} className="pt-4">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 pb-1 sm:px-3">
              <h2 className="text-[0.9375rem] text-accent">{g.name}</h2>
              <button type="button" className={primary} disabled={chosen.length === 0} onClick={() => router.push(`/clinic/orders/new?items=${items}${g.id ? `&supplier=${g.id}` : ""}`)}>{t("clinic.order.make", { n: chosen.length })}</button>
            </div>
            <Records
              columns={[{ label: t("common.name") }, { label: t("items.brandName") }, { label: t("clinic.product.inStock"), end: true }, { label: t("clinic.order.tab.open"), end: true }, { label: t("common.status") }, { label: t("clinic.order.unitCost"), end: true }, { label: t("common.quantity"), end: true }]}
              rows={g.list.map((r) => ({
                key: r.id, faint: !ready(r), onOpen: (at) => setEditing({ row: r, at }),
                lead: <Tick checked={picked.includes(r.id)} label={t("clinic.client.select", { name: r.name })} onChange={(on) => setPicked(on ? [...picked, r.id] : picked.filter((id) => id !== r.id))} />,
                cells: [
                  r.name, r.brand, <span key="h" className="tabular">{r.onHand} {r.unit}</span>, r.onOrder > 0 && <span key="o" className="tabular">{r.onOrder}</span>,
                  r.held ? t("clinic.order.held", { date: formatDate(r.holdUntil!, locale) }) : r.auto ? "" : t("clinic.order.notAuto"), r.unitCost > 0 && <span key="c" className="tabular">{formatMoney(r.unitCost)}</span>,
                  <CountInput key="q" value={qty[r.id] ?? r.qty} min={1} max={99999} className="w-24" label={`${t("common.quantity")}: ${r.name}`} onChange={(n) => setQty({ ...qty, [r.id]: n })} />,
                ],
              }))}
              empty=""
            />
          </section>
        );
      })}
      {editing && <Hold row={editing.row} at={editing.at} today={today} onClose={() => setEditing(null)} />}
    </>
  );
}

function Hold({ row, at, today, onClose }: { row: Row; at: { x: number; y: number }; today: string; onClose: () => void }) {
  const t = useTranslations();
  const [auto, setAuto] = useState(row.auto);
  const [until, setUntil] = useState(row.holdUntil && row.holdUntil > today ? row.holdUntil : "");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <Dialog
      title={row.name} at={at} onClose={onClose}
      footer={
        <>
          <button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className={primary} disabled={busy} onClick={() => start(async () => { const r = await itemOrderingAction({ itemId: row.id, auto, holdUntil: until || null }); if (r.ok) onClose(); else setFailure(r); })}>{t("common.save")}</button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Check checked={auto} onChange={setAuto}>{t("clinic.order.auto")}</Check>
        <Field label={t("clinic.order.holdUntil")} hint={t("clinic.order.holdHint")}><input type="date" min={today} value={until} onChange={(e) => setUntil(e.target.value)} className={inputClass} /></Field>
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
