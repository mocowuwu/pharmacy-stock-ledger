"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import { REAL_TENDERS, type Tender } from "@/lib/clinic/enums";
import type { ClinicOptions } from "@/lib/clinic/options";
import { YesNo } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { iconButton, outline } from "../../../_ui/styles";
import { tenderLabel } from "../../../_ui/tender";

export function PaymentSettings({ initial }: { initial: ClinicOptions["payments"] }) {
  const t = useTranslations();
  const [own, setOwn] = useState("");
  const withOwn = (types: Types): Types => {
    const name = own.trim();
    return !name || types.some((x) => x.name?.toLowerCase() === name.toLowerCase()) ? types : [...types, { tender: "lainnya", name }];
  };
  return (
    <OptionForm
      section="payments" initial={initial}
      pending={own.trim() ? { add: (value) => ({ ...value, types: withOwn(value.types) }), clear: () => setOwn("") } : null}
    >
      {(value, set) => (
        <Panel title={t("clinic.settings.payments")}>
          <div className="flex flex-col gap-3 px-5 pb-4">
            <p className="text-sm">{t("clinic.settings.paymentsHint")}</p>
            <PaymentTypes types={value.types} onChange={(types) => set({ types })} />
            <div className="flex gap-2">
              <input value={own} maxLength={40} placeholder={t("clinic.settings.ownPayment")} aria-label={t("clinic.settings.ownPayment")} onChange={(e) => setOwn(e.target.value)} className={inputClass} />
              <button type="button" className={outline} disabled={withOwn(value.types) === value.types} onClick={() => { set({ types: withOwn(value.types) }); setOwn(""); }}>{t("clinic.checkout.add")}</button>
            </div>
            <YesNo on={value.blankFirst} onChange={(blankFirst) => set({ blankFirst })}>{t("clinic.settings.blankFirst")}</YesNo>
          </div>
        </Panel>
      )}
    </OptionForm>
  );
}

type Types = ClinicOptions["payments"]["types"];

/** What the desk is offered at payment, in the order it is offered. */
function PaymentTypes({ types, onChange }: { types: Types; onChange: (types: Types) => void }) {
  const t = useTranslations();
  const move = (from: number, to: number) => {
    const next = [...types];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  const missing = REAL_TENDERS.filter((x) => x !== "lainnya" && !types.some((y) => y.tender === x));
  return (
    <>
      <ol className="divide-y divide-rule rounded-sm border border-line">
        {types.map((x, i) => (
          <li key={`${x.tender}-${x.name}`} className="flex items-center gap-1 pl-3 text-sm">
            <span className="min-w-0 flex-1">{tenderLabel(t, x.tender, x.name)}</span>
            <button type="button" className={iconButton} disabled={i === 0} aria-label={t("clinic.settings.moveUp")} onClick={() => move(i, i - 1)}><Icon name="left" size={16} className="rotate-90" /></button>
            <button type="button" className={iconButton} disabled={i === types.length - 1} aria-label={t("clinic.settings.moveDown")} onClick={() => move(i, i + 1)}><Icon name="right" size={16} className="rotate-90" /></button>
            <button type="button" className={iconButton} disabled={types.length === 1} aria-label={t("clinic.checkout.remove", { name: tenderLabel(t, x.tender, x.name) })} onClick={() => onChange(types.filter((_, j) => j !== i))}><Icon name="trash" size={16} /></button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        {missing.map((x: Tender) => <button key={x} type="button" className={outline} onClick={() => onChange([...types, { tender: x as Types[number]["tender"], name: null }])}><Icon name="plus" size={16} /> {t(`clinic.tender.${x}`)}</button>)}
      </div>
    </>
  );
}
