"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { assignLevelAction, saveReportListAction, saveUserClinicsAction } from "../../../actions";
import { Check, Radios } from "../../../../_ui/fields";
import { SaveLine } from "../../../../_ui/OptionForm";
import { Panel } from "../../../../_ui/parts";
import { plain } from "../../../../_ui/styles";
import { AccessEditor } from "../../access/Editor";

type Group = { key: string; label: string; reports: Array<{ id: string; name: string }> };

/** A level shared with others, or a list of their own; and which reports, out of those either allows. */
export function AccessForm({ userId, levelId, permissions, levels, reports, groups, places, opens, yours }: {
  userId: string; levelId: string | null; permissions: string[]; levels: Array<{ id: string; name: string }>; reports: string[] | null; groups: Group[];
  /** Every clinic, when there are several; those this account opens; and those whoever is looking may hand out. */
  places: Array<{ id: string; name: string }>; opens: string[]; yours: string[];
}) {
  const t = useTranslations();
  const [level, setLevel] = useState(levelId ?? "");
  const [own, setOwn] = useState(permissions);
  const [list, setList] = useState(reports);
  const [at, setAt] = useState(opens);
  const [dirty, setDirty] = useState({ access: false, reports: false, places: false });
  const save = async () => {
    if (dirty.access) {
      const r = await assignLevelAction({ userId, levelId: level || null, ...(level ? null : { permissions: own }) });
      if (!r.ok) return r;
      setDirty({ ...dirty, access: false });
    }
    if (dirty.places) {
      const r = await saveUserClinicsAction(userId, at);
      if (!r.ok) return r;
      setDirty({ ...dirty, access: false, places: false });
    }
    return dirty.reports ? saveReportListAction(userId, list) : { ok: true as const };
  };
  return (
    <>
      <Panel title={t("clinic.employee.tab.access")}>
        <div className="px-5 pt-1 pb-5">
          <div className="max-w-72">
            <Field label={t("clinic.level.level")} required>
              <select value={level} onChange={(e) => { setLevel(e.target.value); setDirty({ ...dirty, access: true }); }} className={inputClass}>
                {levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                <option value="">{t("clinic.level.customize")}</option>
              </select>
            </Field>
          </div>
        </div>
      </Panel>
      {level === "" && <AccessEditor value={own} onChange={(next) => { setOwn(next); setDirty({ ...dirty, access: true }); }} />}
      {places.length > 1 && (
        <Panel title={t("clinic.branch.opens")}>
          <div className="px-5 pb-4">
            <p className="mb-1 text-sm">{t("clinic.branch.opensHint")}</p>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {places.map((p) => <Check key={p.id} checked={at.includes(p.id)} disabled={!yours.includes(p.id)} onChange={(on) => { setAt(on ? [...at, p.id] : at.filter((id) => id !== p.id)); setDirty({ ...dirty, places: true }); }}>{p.name}</Check>)}
            </div>
          </div>
        </Panel>
      )}
      {groups.length > 0 && <ReportList value={list} groups={groups} onChange={(next) => { setList(next); setDirty({ ...dirty, reports: true }); }} />}
      <SaveLine dirty={dirty.access || dirty.reports || dirty.places} disabled={at.length === 0} save={save} onSaved={() => setDirty({ access: false, reports: false, places: false })} />
    </>
  );
}

/** Report by report, what somebody may open. It narrows what their permissions allow and never widens it. */
function ReportList({ value, onChange, groups }: { value: string[] | null; onChange: (list: string[] | null) => void; groups: Group[] }) {
  const t = useTranslations();
  return (
    <Panel title={t("clinic.report.access.title")}>
      <div className="flex flex-col gap-3 px-5 pb-5">
        <p className="text-sm">{t("clinic.report.access.hint")}</p>
        <Radios
          label={t("clinic.report.access.title")} value={value == null ? "all" : "some"} onChange={(v) => onChange(v === "all" ? null : groups.flatMap((g) => g.reports.map((r) => r.id)))}
          options={[{ value: "all", label: t("clinic.report.access.all") }, { value: "some", label: t("clinic.report.access.some") }]}
        />
        {value && groups.map((g) => {
          const ids = g.reports.map((r) => r.id);
          const every = ids.every((id) => value.includes(id));
          return (
            <fieldset key={g.key}>
              <legend className="sr-only">{g.label}</legend>
              <div className="flex items-center justify-between border-b border-rule"><span className="text-sm font-medium">{g.label}</span><button type="button" className={plain} onClick={() => onChange(every ? value.filter((id) => !ids.includes(id)) : [...new Set([...value, ...ids])])}>{t(every ? "clinic.report.access.none" : "clinic.report.access.every")}</button></div>
              <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                {g.reports.map((r) => <Check key={r.id} checked={value.includes(r.id)} onChange={(on) => onChange(on ? [...value, r.id] : value.filter((id) => id !== r.id))}>{r.name}</Check>)}
              </div>
            </fieldset>
          );
        })}
      </div>
    </Panel>
  );
}
