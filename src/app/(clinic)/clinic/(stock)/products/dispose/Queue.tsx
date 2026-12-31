"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "../../../../_ui/form";
import { Records } from "../../../../_ui/lists";
import { Tag } from "../../../../_ui/parts";
import { plain } from "../../../../_ui/styles";
import { WriteOff, type Batch } from "../../../../_ui/WriteOff";

export function Queue({ rows, witnesses }: { rows: Array<Batch & { code: string; supplier: string; value: string }>; witnesses: Array<{ id: string; fullName: string }> }) {
  const t = useTranslations();
  const [open, setOpen] = useState<Batch | null>(null);
  const [done, setDone] = useState<string | null>(null);
  return (
    <section className="pb-4 sm:px-6">
      <h3 className="px-4 pt-4 pb-1 text-lg sm:px-0">{t("dispose.queue")}</h3>
      {done && <div role="status" className="py-2"><Alert tone="notice">{done}</Alert></div>}
      <Records
        columns={[{ label: t("receive.item") }, { label: t("receive.lot") }, { label: t("receive.expiry") }, { label: t("receive.supplier") }, { label: t("common.status") }, { label: t("dispose.onHand"), end: true }, { label: t("dispose.costValue"), end: true }, { label: "", end: true, wide: true }]}
        rows={rows.map((b) => ({
          key: b.id, onOpen: () => { setDone(null); setOpen(b); },
          cells: [
            b.name, b.lot, <span key="e" className={`tabular ${b.expired ? "text-critical" : ""}`}>{b.expiry}</span>, b.supplier, <Tag key="s" tone={b.expired ? "critical" : "warning"}>{t(b.expired ? "dispose.expired" : "dispose.quarantinedStock")}</Tag>,
            <span key="q" className="tabular">{b.qty} {b.unit}</span>, <span key="v" className="tabular">{b.value}</span>, <span key="o" aria-hidden="true" className={plain}>{t("dispose.disposeThis")}</span>,
          ],
        }))}
        empty={t("dispose.queueEmpty")}
      />
      {open && <WriteOff batch={open} witnesses={witnesses} onClose={() => setOpen(null)} onDone={(said) => { setOpen(null); setDone(said); }} />}
    </section>
  );
}
