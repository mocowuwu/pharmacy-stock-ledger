"use client";

import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { ClinicOptions } from "@/lib/clinic/options";
import { CountInput, YesNo } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { iconButton, plain } from "../../../_ui/styles";

export function TicketSettings({ initial }: { initial: ClinicOptions["tickets"] }) {
  const t = useTranslations();
  return (
    <OptionForm section="tickets" initial={initial}>
      {(value, set) => (
        <>
          <Panel title={t("clinic.settings.tickets")}>
            <div className="px-5 pb-4"><YesNo on={value.closeOnVisitDay} onChange={(closeOnVisitDay) => set({ closeOnVisitDay })}>{t("clinic.settings.closeOnVisitDay")}</YesNo></div>
          </Panel>
          <Panel title={t("clinic.settings.tipOffer")}>
            <div className="flex flex-col gap-3 px-5 pb-5">
              <p className="text-sm">{t("clinic.settings.tipOfferHint")}</p>
              <div className="flex flex-wrap items-center gap-2">
                {value.tipPercents.map((p, i) => (
                  <span key={i} className="flex items-center gap-1 text-sm">
                    <CountInput value={p} min={1} max={100} className="w-20" label={t("clinic.settings.tipPercent", { n: i + 1 })} onChange={(n) => set({ tipPercents: value.tipPercents.map((x, j) => (j === i ? n : x)) })} />%
                    <button type="button" className={iconButton} aria-label={t("clinic.settings.removeAmount")} onClick={() => set({ tipPercents: value.tipPercents.filter((_, j) => j !== i) })}><Icon name="close" size={16} /></button>
                  </span>
                ))}
                {value.tipPercents.length < 3 && <button type="button" className={plain} onClick={() => set({ tipPercents: [...value.tipPercents, [10, 15, 20][value.tipPercents.length]] })}><Icon name="plus" size={18} /> {t("clinic.checkout.add")}</button>}
              </div>
              {value.tipPercents.length > 0 && (
                <div className="max-w-60">
                  <Field label={t("clinic.settings.tipBase")}>
                    <select value={value.tipBase} onChange={(e) => set({ tipBase: e.target.value as typeof value.tipBase })} className={inputClass}>
                      <option value="services">{t("clinic.settings.tipOnServices")}</option><option value="ticket">{t("clinic.settings.tipOnTicket")}</option>
                    </select>
                  </Field>
                </div>
              )}
            </div>
          </Panel>
        </>
      )}
    </OptionForm>
  );
}
