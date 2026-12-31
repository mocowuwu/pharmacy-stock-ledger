"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { addTaxRateAction } from "../../setup-actions";
import type { Failure } from "../../result";
import { PercentInput } from "../../checkout/_parts/Discounts";
import { Icon } from "../../../_ui/icons";
import { Dialog, Refusal } from "../../../_ui/parts";
import { neutral, plain, primary } from "../../../_ui/styles";

/** A rate from a day on. The one before it ends the day before; neither is ever edited. */
export function AddRate({ today }: { today: string }) {
  const t = useTranslations();
  const [form, setForm] = useState<{ name: string; rateBps: number; effectiveFrom: string } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const close = () => { setForm(null); setFailure(null); };
  return (
    <>
      <button type="button" className={plain} onClick={() => setForm({ name: "PPN", rateBps: 0, effectiveFrom: today })}><Icon name="plus" size={18} /> {t("settings.addTaxRate")}</button>
      {form && (
        <Dialog
          title={t("settings.addTaxRate")} onClose={close}
          footer={
            <>
              <button type="button" className={neutral} onClick={close}>{t("common.cancel")}</button>
              <button
                type="button" className={primary} disabled={busy || !form.name.trim() || form.rateBps <= 0 || !form.effectiveFrom}
                onClick={() => start(async () => { const r = await addTaxRateAction(form); if (r.ok) close(); else setFailure(r); })}
              >
                {t("common.save")}
              </button>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label={t("settings.taxRateName")} required><input value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} /></Field>
            <Field label={t("settings.taxRatePercent")} required><PercentInput bps={form.rateBps} label={t("settings.taxRatePercent")} onChange={(rateBps) => setForm({ ...form, rateBps })} /></Field>
            <Field label={t("settings.taxRateFrom")} required><input type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} className={inputClass} /></Field>
          </div>
          <Refusal failure={failure} />
        </Dialog>
      )}
    </>
  );
}
