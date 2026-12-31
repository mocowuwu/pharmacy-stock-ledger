"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { formatExpiry } from "@/lib/format/date";
import { batchesToSellAction } from "../../actions";
import { Icon } from "../../../_ui/icons";

type Batch = { id: string; lot: string | null; expiresOn: string; qty: number };

/**
 * Which box is about to leave: the first to expire, to be checked against the
 * one in hand. Whoever may can take another, and then says why.
 */
export function BatchPick({ itemId, clinicId, batchId, reason, mayChoose, onChange }: {
  itemId: string;
  /** The ticket's clinic: its shelf, whichever one is open. */
  clinicId: string;
  batchId: string | null;
  reason: string;
  mayChoose: boolean;
  onChange: (change: { batchId?: string | null; batchReason?: string }) => void;
}) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [batches, setBatches] = useState<Batch[]>([]);
  useEffect(() => {
    let live = true;
    void batchesToSellAction(itemId, clinicId).then((r) => { if (live && r.ok) setBatches(r.data); });
    return () => { live = false; };
  }, [itemId, clinicId]);
  if (batches.length === 0) return null;
  const words = (b: Batch) => `${b.lot ?? t("stock.legacyLot")} · ${formatExpiry(b.expiresOn, locale)}`;
  const label = <span className="flex items-center gap-1.5"><Icon name="orders" size={18} /> {t("sell.batch")}</span>;
  if (!mayChoose || batches.length === 1) {
    return <>{label}<span className="tabular">{words(batches.find((b) => b.id === batchId) ?? batches[0])}</span></>;
  }
  // Chosen earlier and no longer there: shown as what it is, so it can be changed.
  const gone = batchId != null && !batches.some((b) => b.id === batchId);
  return (
    <>
      {label}
      <select
        value={batchId ?? ""} aria-label={t("sell.batch")} className={`tabular w-full max-w-64 ${inputBase}`}
        onChange={(e) => onChange({ batchId: e.target.value || null, batchReason: e.target.value ? reason : "" })}
      >
        <option value="">{words(batches[0])}</option>
        {batches.slice(1).map((b) => <option key={b.id} value={b.id}>{words(b)} ({b.qty})</option>)}
        {gone && <option value={batchId}>{t("clinic.errors.batch_gone")}</option>}
      </select>
      {batchId && (
        <input
          value={reason} maxLength={200} aria-label={t("sell.overrideReason")} placeholder={t("sell.overrideReason")}
          onChange={(e) => onChange({ batchReason: e.target.value })} className={`col-span-2 max-w-sm ${inputClass}`}
        />
      )}
    </>
  );
}
