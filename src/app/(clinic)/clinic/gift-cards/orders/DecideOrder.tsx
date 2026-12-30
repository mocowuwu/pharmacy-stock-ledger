"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { ClinicOptions } from "@/lib/clinic/options";
import { formatMoney } from "@/lib/format/money";
import { cancelGiftOrderAction, payGiftOrderAction } from "../../actions";
import type { Failure } from "../../result";
import { Dialog, Refusal } from "../../../_ui/parts";
import { outline, primary, plain } from "../../../_ui/styles";
import { tenderLabel } from "../../../_ui/tender";

export function DecideOrder({ id, amount, types }: { id: string; amount: number; types: ClinicOptions["payments"]["types"] }) {
  const t = useTranslations();
  const [open, setOpen] = useState<"pay" | "cancel" | null>(null);
  const [type, setType] = useState(Math.max(0, types.findIndex((x) => x.tender === "transfer")));
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const decide = () => start(async () => {
    const r = open === "pay" ? await payGiftOrderAction({ orderId: id, tender: types[type].tender, tenderName: types[type].name }) : await cancelGiftOrderAction(id);
    setFailure(r.ok ? null : r);
    if (r.ok) setOpen(null);
  });
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className={plain} onClick={() => setOpen("cancel")}>{t("clinic.gift.cancelOrder")}</button>
      <button type="button" className={primary} onClick={() => setOpen("pay")}>{t("clinic.gift.moneyHere")}</button>
      {open && (
        <Dialog
          title={t(open === "pay" ? "clinic.gift.moneyHere" : "clinic.gift.cancelOrder")} onClose={() => setOpen(null)}
          footer={<><button type="button" className={outline} onClick={() => setOpen(null)}>{t("common.back")}</button><button type="button" className={primary} disabled={busy} onClick={decide}>{t(open === "pay" ? "clinic.gift.makeCard" : "clinic.gift.cancelOrder")}</button></>}
        >
          <div className="flex flex-col gap-3 text-sm">
            <p>{t(open === "pay" ? "clinic.gift.payHint" : "clinic.gift.cancelHint", { amount: formatMoney(amount) })}</p>
            {open === "pay" && <Field label={t("clinic.checkout.tender")}><select value={type} onChange={(e) => setType(Number(e.target.value))} className={inputClass}>{types.map((x, i) => <option key={`${x.tender}-${x.name}`} value={i}>{tenderLabel(t, x.tender, x.name)}</option>)}</select></Field>}
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </div>
  );
}
