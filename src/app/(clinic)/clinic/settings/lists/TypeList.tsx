"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import type { ClinicSettingsInput } from "@/lib/clinic/catalogue";
import { saveSettingsAction } from "../../actions";
import { Icon } from "../../../_ui/icons";
import { SaveLine } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { iconButton, plain } from "../../../_ui/styles";

/** The kinds of appointment staff choose from while booking. */
export function TypeList({ settings }: { settings: Required<ClinicSettingsInput> }) {
  const t = useTranslations();
  const [types, setTypes] = useState<string[]>(settings.appointmentTypes);
  const [dirty, setDirty] = useState(false);
  const put = (next: string[]) => { setTypes(next); setDirty(true); };
  return (
    <>
      <Panel title={t("clinic.settings.types")}>
        <ul className="flex flex-col gap-2 px-5 pt-1">
          {types.map((type, i) => (
            <li key={i} className="flex items-center gap-1">
              <input value={type} maxLength={80} aria-label={t("clinic.settings.typeNumber", { n: i + 1 })} onChange={(e) => put(types.map((x, j) => (j === i ? e.target.value : x)))} className={inputClass} />
              <button type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name: type || i + 1 })} onClick={() => put(types.filter((_, j) => j !== i))}><Icon name="trash" size={18} /></button>
            </li>
          ))}
        </ul>
        <div className="px-3 py-2"><button type="button" className={plain} onClick={() => put([...types, ""])}><Icon name="plus" size={18} /> {t("clinic.settings.addType")}</button></div>
      </Panel>
      <SaveLine dirty={dirty} save={() => saveSettingsAction({ ...settings, appointmentTypes: types.map((x) => x.trim()).filter(Boolean) })} onSaved={() => { setTypes(types.map((x) => x.trim()).filter(Boolean)); setDirty(false); }} />
    </>
  );
}
