"use client";

import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import type { ClinicOptions } from "@/lib/clinic/options";
import { CountInput, Radios, YesNo } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { iconButton, plain } from "../../../_ui/styles";

type Options = ClinicOptions["payroll"];

export function PayrollSettings({ initial }: { initial: Options }) {
  const t = useTranslations();
  return (
    <OptionForm section="payroll" initial={initial}>
      {(value, set) => {
        const rule = (i: number, change: Partial<Options["overtime"][number]>) => set({ overtime: value.overtime.map((o, j) => (j === i ? { ...o, ...change } : o)) });
        return (
          <>
            <Panel title={t("clinic.payroll.cycle")}>
              <div className="px-5 pt-1 pb-5"><div className="max-w-72">
                <Field label={t("clinic.payroll.cycle")}>
                  <select value={value.cycle} onChange={(e) => set({ cycle: e.target.value as Options["cycle"] })} className={inputClass}>
                    {(["1", "2", "3", "4", "month"] as const).map((c) => <option key={c} value={c}>{t(`clinic.payroll.cycles.${c}`)}</option>)}
                  </select>
                </Field>
              </div></div>
            </Panel>
            <Panel title={t("clinic.payroll.overtime")}>
              <div className="flex flex-col gap-2 px-5 pb-3">
                <p className="text-sm">{t("clinic.payroll.overtimeHint")}</p>
                {value.overtime.map((o, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                    {t("clinic.payroll.after")}
                    <CountInput value={o.hours} min={1} max={336} className="w-20" label={t("clinic.payroll.hours")} onChange={(hours) => rule(i, { hours })} />
                    {t("clinic.payroll.hoursPer")}
                    <select value={o.per} aria-label={t("clinic.payroll.hoursPer")} onChange={(e) => rule(i, { per: e.target.value as Options["overtime"][number]["per"] })} className={inputBase}>
                      {(["day", "week", "two_weeks"] as const).map((p) => <option key={p} value={p}>{t(`clinic.payroll.per.${p}`)}</option>)}
                    </select>
                    {t("clinic.payroll.pays")}
                    <CountInput value={o.percent} min={100} max={500} className="w-20" label={t("clinic.payroll.rate")} onChange={(percent) => rule(i, { percent })} />
                    %
                    <button type="button" className={iconButton} aria-label={t("clinic.payroll.removeRule")} onClick={() => set({ overtime: value.overtime.filter((_, j) => j !== i) })}><Icon name="trash" size={18} /></button>
                  </div>
                ))}
                {value.overtime.length < 2 && <button type="button" className={`${plain} -ml-2 self-start`} onClick={() => set({ overtime: [...value.overtime, { per: "week", hours: 40, percent: 150 }] })}><Icon name="plus" size={18} /> {t("clinic.payroll.addRule")}</button>}
              </div>
            </Panel>
            <Panel title={t("clinic.payroll.commission")}>
              <div className="flex flex-col gap-2 px-5 pb-4">
                <p className="text-sm">{t("clinic.payroll.productBasis")}</p>
                <Radios label={t("clinic.payroll.productBasis")} value={value.productOn} options={(["price", "profit"] as const).map((p) => ({ value: p, label: t(`clinic.payroll.basis.${p}`) }))} onChange={(productOn) => set({ productOn })} />
                <YesNo on={value.originalPrice} onChange={(originalPrice) => set({ originalPrice })}>{t("clinic.payroll.originalPrice")}</YesNo>
              </div>
            </Panel>
          </>
        );
      }}
    </OptionForm>
  );
}
