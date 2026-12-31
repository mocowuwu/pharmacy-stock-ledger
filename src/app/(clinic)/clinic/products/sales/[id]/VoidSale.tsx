"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../result";
import { voidSaleAction } from "../../../stock-actions";
import { ReasonField } from "../../../../_ui/fields";
import { Dialog, Refusal } from "../../../../_ui/parts";
import { danger, neutral } from "../../../../_ui/styles";

/** Undoes a sale that should never have been rung up: every unit goes back to its batch, and the sale stays on record. */
export function VoidSale({ id }: { id: string }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () => start(async () => { const r = await voidSaleAction(id, reason.trim()); if (r.ok) setOpen(false); else setFailure(r); });
  return (
    <>
      <button type="button" className={danger} onClick={() => { setFailure(null); setOpen(true); }}>{t("sales.void")}</button>
      {open && (
        <Dialog
          title={t("sales.void")} onClose={() => setOpen(false)}
          footer={<><button type="button" className={neutral} onClick={() => setOpen(false)}>{t("common.cancel")}</button><button type="button" className={danger} disabled={busy || !reason.trim()} onClick={save}>{t("sales.voidConfirm")}</button></>}
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">{t("clinic.stock.voidHint")}</p>
            <ReasonField value={reason} onChange={setReason} />
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
