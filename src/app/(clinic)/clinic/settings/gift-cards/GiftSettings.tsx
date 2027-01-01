"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { clinicPath } from "@/lib/branches/ids";
import type { ClinicOptions } from "@/lib/clinic/options";
import { CopyLine } from "../../../_ui/CopyLine";
import { Check, MoneyInput } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { iconButton, plain } from "../../../_ui/styles";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";

export function GiftSettings({ clinic, initial, address, payWords }: { clinic: string | null; initial: ClinicOptions["onlineGifts"]; address: string | null; payWords: boolean }) {
  const t = useTranslations();
  const page = clinicPath("/book/gift-cards", clinic);
  return (
    <OptionForm section="onlineGifts" initial={initial}>
      {(value, set) => (
        <Panel title={t("clinic.gift.settings")}>
          <div className="flex flex-col gap-3.5 px-5 pt-1 pb-5">
          <p className="text-sm">{t("clinic.gift.settingsHint")}</p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Check checked={value.enabled} onChange={(enabled) => set({ enabled })}>{t("clinic.gift.enabled")}</Check>
            {initial.enabled && <Link href={page} target="_blank" className={plain}>{t("clinic.settings.openPage")}</Link>}
          </div>
          {value.enabled && !payWords && <p className="text-sm text-warning-ink">{t("clinic.gift.noPayWords")} <Link href="/clinic/online" className="font-semibold underline">{t("clinic.site.payWords")}</Link></p>}
          {address && <CopyLine label={t("clinic.site.link")} value={`${address}${page}`} />}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("clinic.web.headline")}><input value={value.headline ?? ""} maxLength={120} onChange={(e) => set({ headline: e.target.value || null })} className={inputClass} /></Field>
            <Field label={t("clinic.site.color")}><input type="color" value={value.color} onChange={(e) => set({ color: e.target.value })} className="h-11 w-16 cursor-pointer rounded border border-line bg-surface p-1" /></Field>
          </div>
          <fieldset>
            <legend className="mb-1.5 text-xs text-muted">{t("clinic.gift.amounts")}</legend>
            <ul className="flex flex-col gap-2">
              {value.amounts.map((a, i) => (
                <li key={i} className="flex max-w-xs items-center gap-1">
                  <MoneyInput value={a || null} label={t("clinic.gift.amountNumber", { n: i + 1 })} onChange={(v) => set({ amounts: value.amounts.map((x, j) => (j === i ? (v ?? 0) : x)) })} />
                  <button type="button" className={iconButton} aria-label={t("clinic.gift.removeAmount", { n: i + 1 })} onClick={() => set({ amounts: value.amounts.filter((_, j) => j !== i) })}><Icon name="trash" size={18} /></button>
                </li>
              ))}
            </ul>
            {value.amounts.length < 5 && <button type="button" className={`${plain} -ml-3`} onClick={() => set({ amounts: [...value.amounts, 100_000] })}><Icon name="plus" size={18} /> {t("clinic.gift.addAmount")}</button>}
          </fieldset>
          <Check checked={value.custom} onChange={(custom) => set({ custom })}>{t("clinic.gift.custom")}</Check>
          {value.custom && (
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("clinic.gift.min")}><MoneyInput value={value.min || null} label={t("clinic.gift.min")} onChange={(v) => set({ min: v ?? 0 })} /></Field>
              <Field label={t("clinic.gift.max")}><MoneyInput value={value.max || null} label={t("clinic.gift.max")} onChange={(v) => set({ max: v ?? 0 })} /></Field>
            </div>
          )}
          <div className="max-w-60"><Field label={t("clinic.gift.expiryDays")} hint={t("clinic.gift.expiryHint")}><input type="number" min={0} max={3650} value={value.expiryDays} onChange={(e) => set({ expiryDays: Math.max(0, Math.min(3650, Math.trunc(Number(e.target.value) || 0))) })} className={`tabular ${inputClass}`} /></Field></div>
          <Field label={t("clinic.gift.policy")}><textarea rows={4} value={value.policy ?? ""} maxLength={2000} onChange={(e) => set({ policy: e.target.value || null })} className={inputClass} /></Field>
          </div>
        </Panel>
      )}
    </OptionForm>
  );
}
