"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "../../../_ui/form";
import { Records } from "../../../_ui/lists";
import { plain } from "../../../_ui/styles";
import { WriteOff, type Batch } from "../../../_ui/WriteOff";

type Row = Batch & { supplier: string; status: string; faint: boolean; cost: string | null };

/** What is on the shelf, batch by batch, in the order it should leave. A broken or recalled one is written off from here. */
export function Shelf({ rows, cost, witnesses }: { rows: Row[]; cost: boolean; witnesses: Array<{ id: string; fullName: string }> | null }) {
  const t = useTranslations();
  const [open, setOpen] = useState<Row | null>(null);
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      {done && <div role="status" className="px-3 pb-2"><Alert tone="notice">{done}</Alert></div>}
      <Records
        columns={[
          { label: t("receive.lot") }, { label: t("receive.expiry") }, { label: t("clinic.order.supplier") }, { label: t("common.status") }, { label: t("stock.remaining"), end: true },
          ...(cost ? [{ label: t("clinic.order.unitCost"), end: true }] : []), ...(witnesses ? [{ label: "", end: true, wide: true }] : []),
        ]}
        rows={rows.map((b) => ({
          key: b.id, faint: b.faint,
          cells: [
            b.lot, <span key="e" className={`tabular ${b.expired ? "text-critical" : ""}`}>{b.expiry}</span>, b.supplier, b.status, <span key="q" className="tabular">{b.qty}</span>, ...(cost ? [<span key="c" className="tabular">{b.cost}</span>] : []),
            ...(witnesses ? [<button key="w" type="button" className={plain} onClick={() => { setDone(null); setOpen(b); }}>{t("dispose.disposeThis")}</button>] : []),
          ],
        }))}
        empty={t("clinic.product.noStock")}
      />
      {open && witnesses && <WriteOff batch={open} witnesses={witnesses} onClose={() => setOpen(null)} onDone={(said) => { setOpen(null); setDone(said); }} />}
    </>
  );
}
