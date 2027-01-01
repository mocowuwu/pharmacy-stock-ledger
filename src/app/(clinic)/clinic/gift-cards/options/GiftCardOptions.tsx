"use client";

import { useTranslations } from "next-intl";
import type { ClinicOptions } from "@/lib/clinic/options";
import { CountInput, MoneyInput, YesNo } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { iconButton, plain } from "../../../_ui/styles";

export function GiftCardOptions({ initial }: { initial: ClinicOptions["giftCards"] }) {
  const t = useTranslations();
  return (
    <OptionForm section="giftCards" initial={initial}>
      {(value, set) => (
        <>
          <Panel title={t("clinic.giftCard.reuse")}>
            <div className="flex flex-col gap-2 px-5 pt-1 pb-4 text-sm">
              <p>{t("clinic.giftCard.reuseHint")}</p>
              <YesNo on={value.allowResell} onChange={(allowResell) => set({ allowResell })}>{t("clinic.settings.allowResell")}</YesNo>
            </div>
          </Panel>
          <Panel title={t("clinic.giftCard.expirationTitle")}>
            <div className="flex flex-col gap-2 px-5 pt-1 pb-4 text-sm">
              <p>{t("clinic.giftCard.expirationHint")}</p>
              <YesNo on={value.autoExpiryMonths > 0} onChange={(on) => set({ autoExpiryMonths: on ? 12 : 0 })}>{t("clinic.giftCard.autoExpiry")}</YesNo>
              {value.autoExpiryMonths > 0 && (
                <span className="flex flex-wrap items-center gap-2 pl-5">
                  {t("clinic.giftCard.after")} <CountInput value={value.autoExpiryMonths} min={1} max={120} className="w-20" label={t("clinic.settings.autoExpiry")} onChange={(autoExpiryMonths) => set({ autoExpiryMonths })} /> {t("clinic.months")}
                </span>
              )}
              <YesNo on={value.requireExpiry} onChange={(requireExpiry) => set({ requireExpiry })}>{t("clinic.settings.requireExpiry")}</YesNo>
            </div>
          </Panel>
          <Panel title={t("clinic.settings.quickAmounts")}>
            <div className="flex flex-wrap items-center gap-2 px-5 pt-1 pb-4">
              {value.quickAmounts.map((a, i) => (
                <span key={i} className="flex items-center">
                  <MoneyInput className="w-32" value={a} label={t("clinic.checkout.amount")} onChange={(v) => { if (v) set({ quickAmounts: value.quickAmounts.map((x, j) => (j === i ? v : x)) }); }} />
                  <button type="button" className={iconButton} aria-label={t("clinic.settings.removeAmount")} onClick={() => set({ quickAmounts: value.quickAmounts.filter((_, j) => j !== i) })}><Icon name="close" size={16} /></button>
                </span>
              ))}
              {value.quickAmounts.length < 8 && <button type="button" className={plain} onClick={() => set({ quickAmounts: [...value.quickAmounts, 100_000] })}><Icon name="plus" size={18} /> {t("clinic.checkout.add")}</button>}
            </div>
          </Panel>
        </>
      )}
    </OptionForm>
  );
}
