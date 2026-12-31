"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import type { ClinicSettingsInput } from "@/lib/clinic/catalogue";
import { saveCategoryAction, saveSettingsAction } from "../../actions";
import type { Failure } from "../../result";
import { ArchiveButton } from "../../../_ui/ArchiveButton";
import { Icon } from "../../../_ui/icons";
import { SaveLine } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { iconButton, plain } from "../../../_ui/styles";

type Category = { id: string; name: string; color: string };
type Look = Pick<Category, "name" | "color">;
const blank: Look = { name: "", color: "#3a8fb7" };

/** Both lists, and the one Save under them: whatever is typed on this page is what it keeps. */
export function Lists({ categories, settings }: { categories: Category[]; settings: Required<ClinicSettingsInput> }) {
  const t = useTranslations();
  const [edits, setEdits] = useState<Record<string, Look>>({});
  const [added, setAdded] = useState<Look>(blank);
  const [types, setTypes] = useState<string[] | null>(null);
  const shown = types ?? settings.appointmentTypes;
  const isNew = added.name.trim() !== "";
  const changed = categories.filter((c) => edits[c.id] && (edits[c.id].name.trim() !== c.name || edits[c.id].color !== c.color));

  /** One after another, forgetting each as it lands: a refusal halfway leaves only what was not saved. */
  const save = async (): Promise<{ ok: true } | Failure> => {
    for (const { id } of changed) {
      const result = await saveCategoryAction({ id, ...edits[id] });
      if (!result.ok) return result;
      setEdits((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)));
    }
    if (isNew) {
      const result = await saveCategoryAction({ id: null, ...added });
      if (!result.ok) return result;
      setAdded(blank);
    }
    if (types) {
      const result = await saveSettingsAction({ ...settings, appointmentTypes: types.map((x) => x.trim()).filter(Boolean) });
      if (!result.ok) return result;
      setTypes(null);
    }
    return { ok: true };
  };

  const row = (look: Look, set: (look: Look) => void, hint?: string) => (
    <>
      <input type="color" value={look.color} onChange={(e) => set({ ...look, color: e.target.value })} aria-label={t("clinic.category.color")} className="h-11 w-11 shrink-0 cursor-pointer rounded border border-line bg-surface p-1" />
      <input value={look.name} maxLength={80} placeholder={hint} onChange={(e) => set({ ...look, name: e.target.value })} aria-label={hint ?? t("clinic.category.name")} className={inputClass} />
    </>
  );
  return (
    <>
      <Panel title={t("clinic.category.title")}>
        <div className="px-5 pt-1 pb-5">
          <p className="mb-3 text-sm">{t("clinic.category.hint")}</p>
          <ul className="flex flex-col gap-3">
            {categories.map((c) => (
              <li key={c.id} className="flex items-center gap-2">
                {row(edits[c.id] ?? c, (look) => setEdits({ ...edits, [c.id]: { name: look.name, color: look.color } }))}
                <ArchiveButton kind="category" id={c.id} archived={false} />
              </li>
            ))}
            <li className="flex items-center gap-2">{row(added, setAdded, t("clinic.category.new"))}</li>
          </ul>
        </div>
      </Panel>
      <Panel title={t("clinic.settings.types")}>
        <ul className="flex flex-col gap-2 px-5 pt-1">
          {shown.map((type, i) => (
            <li key={i} className="flex items-center gap-1">
              <input value={type} maxLength={80} aria-label={t("clinic.settings.typeNumber", { n: i + 1 })} onChange={(e) => setTypes(shown.map((x, j) => (j === i ? e.target.value : x)))} className={inputClass} />
              <button type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name: type || i + 1 })} onClick={() => setTypes(shown.filter((_, j) => j !== i))}><Icon name="trash" size={18} /></button>
            </li>
          ))}
        </ul>
        <div className="px-3 py-2"><button type="button" className={plain} onClick={() => setTypes([...shown, ""])}><Icon name="plus" size={18} /> {t("clinic.settings.addType")}</button></div>
      </Panel>
      <SaveLine dirty={isNew || changed.length > 0 || types != null} disabled={changed.some((c) => !edits[c.id].name.trim())} save={save} />
    </>
  );
}
