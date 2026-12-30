"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { ClinicGoals } from "@/lib/clinic/options";
import { MoneyInput } from "../../_ui/fields";
import { Dialog, Refusal } from "../../_ui/parts";
import { neutral, primary } from "../../_ui/styles";
import { saveOptionAction } from "../actions";
import type { Failure } from "../result";

type Key = keyof ClinicGoals;
const GROUPS: Array<{ key: "each_day" | "average"; money: Key[]; count: Key[]; percent: Key[] }> = [
  { key: "each_day", money: ["sales", "services", "products"], count: ["tickets", "newClients"], percent: ["productivity"] },
  { key: "average", money: ["averageService", "retailPerTicket", "retailPerServiceTicket", "retailPerRetailTicket"], count: [], percent: ["prebooked", "retention", "newRetention"] },
];

/** What each figure on the dashboard should come to. An empty field is no goal. */
export function Goals({ goals }: { goals: ClinicGoals }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(goals);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (key: Key, n: number | null) => setValue((v) => ({ ...v, [key]: n || null }));
  const save = () => start(async () => {
    const result = await saveOptionAction("goals", value);
    if (result.ok) setOpen(false);
    else setFailure(result);
  });
  const plainNumber = (key: Key, suffix: string, max: number) => (
    <Field key={key} label={`${t(`clinic.dash.goal.${key}`)}${suffix}`}>
      <input type="number" inputMode="numeric" min={1} max={max} value={value[key] ?? ""} onChange={(e) => set(key, e.target.value === "" ? null : Math.min(max, Math.max(1, Math.trunc(Number(e.target.value)))))} className={inputClass} />
    </Field>
  );
  return (
    <>
      <button type="button" className={primary} onClick={() => { setValue(goals); setFailure(null); setOpen(true); }}>{t("clinic.dash.manageGoals")}</button>
      {open && (
        <Dialog title={t("clinic.dash.manageGoals")} onClose={() => setOpen(false)} footer={<><button type="button" className={neutral} onClick={() => setOpen(false)}>{t("common.cancel")}</button><button type="button" className={primary} disabled={busy} onClick={save}>{t("common.save")}</button></>}>
          <div className="flex flex-col gap-5">
            <p className="text-sm">{t("clinic.dash.goalHint")}</p>
            {GROUPS.map((g) => (
              <fieldset key={g.key}>
                <legend className="mb-2 text-sm font-medium">{t(`clinic.dash.goalGroup.${g.key}`)}</legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {g.money.map((key) => <Field key={key} label={t(`clinic.dash.goal.${key}`)}><MoneyInput value={value[key]} onChange={(n) => set(key, n)} label={t(`clinic.dash.goal.${key}`)} /></Field>)}
                  {g.count.map((key) => plainNumber(key, "", 100_000))}
                  {g.percent.map((key) => plainNumber(key, " (%)", 100))}
                </div>
              </fieldset>
            ))}
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
