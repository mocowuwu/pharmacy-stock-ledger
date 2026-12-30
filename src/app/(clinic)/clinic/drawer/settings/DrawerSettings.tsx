"use client";

import { useTranslations } from "next-intl";
import { Field } from "@/app/(clinic)/_ui/form";
import type { ClinicOptions } from "@/lib/clinic/options";
import { formatMoney } from "@/lib/format/money";
import { Check, MoneyInput, Radios, YesNo } from "../../../_ui/fields";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";

/** Rupiah notes and coins still in use. */
const PIECES = [100_000, 75_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 200, 100, 50];

export function DrawerSettings({ initial }: { initial: ClinicOptions["drawer"] }) {
  const t = useTranslations();
  return (
    <OptionForm section="drawer" initial={initial}>
      {(value, set) => (
        <>
          <Panel title={t("clinic.drawer.startWith")}>
            <div className="flex flex-col gap-3 px-5 pb-5">
              <Radios label={t("clinic.drawer.startWith")} value={value.carryOver ? "carry" : "fixed"} options={[{ value: "carry", label: t("clinic.drawer.carryOver") }, { value: "fixed", label: t("clinic.drawer.fixedStart") }]} onChange={(v) => set({ carryOver: v === "carry" })} />
              <div className="max-w-60">
                <Field label={t("clinic.drawer.startAmount")} hint={value.carryOver ? t("clinic.drawer.firstOnly") : undefined}>
                  <MoneyInput value={value.startAmount} label={t("clinic.drawer.startAmount")} onChange={(v) => set({ startAmount: v ?? 0 })} />
                </Field>
              </div>
            </div>
          </Panel>
          <Panel title={t("clinic.drawer.countWhat")}>
            <div className="px-5 pb-4">
              <YesNo on={value.includePharmacy} onChange={(includePharmacy) => set({ includePharmacy })}>{t("clinic.drawer.includePharmacy")}</YesNo>
              <YesNo on={value.includeContractors} onChange={(includeContractors) => set({ includeContractors })}>{t("clinic.drawer.includeContractors")}</YesNo>
            </div>
          </Panel>
          <Panel title={t("clinic.drawer.pieces")}>
            <div className="grid grid-cols-2 gap-x-4 px-5 pb-4 sm:grid-cols-4">
              {PIECES.map((p) => <Check key={p} checked={value.denominations.includes(p)} onChange={(on) => set({ denominations: on ? [...value.denominations, p].sort((a, b) => b - a) : value.denominations.filter((x) => x !== p) })}>{formatMoney(p)}</Check>)}
            </div>
          </Panel>
        </>
      )}
    </OptionForm>
  );
}
