"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import { removeLevelAction, saveLevelAction } from "../../../actions";
import type { Failure } from "../../../result";
import { Panel, Refusal, SaveBar } from "../../../../_ui/parts";
import { neutral, primary } from "../../../../_ui/styles";
import { AccessEditor } from "../Editor";

export function LevelForm({ level, used, starts }: {
  level: { id: string; name: string; permissions: string[] } | null; used: number; starts: Array<{ key: string; name: string; permissions: string[] }>;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [name, setName] = useState(level?.name ?? "");
  const [permissions, setPermissions] = useState<string[]>(level?.permissions ?? []);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (act: () => Promise<{ ok: true } | Failure>) => start(async () => { const r = await act(); if (r.ok) router.push("/clinic/employees/access"); else setFailure(r); });
  return (
    <>
      {used > 0 && <Alert tone="notice">{t("clinic.level.changesAll", { count: used })}</Alert>}
      <Panel title={t("clinic.level.level")}>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-2">
          <Field label={t("common.name")} required><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={inputClass} /></Field>
          <Field label={t("clinic.level.copy")}>
            <select value="" onChange={(e) => { const from = starts.find((s) => s.key === e.target.value); if (from) setPermissions([...from.permissions]); }} className={inputClass}>
              <option value="">{t("clinic.level.pickCopy")}</option>
              {starts.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
            </select>
          </Field>
        </div>
      </Panel>
      <AccessEditor value={permissions} onChange={setPermissions} />
      <Refusal failure={failure} />
      <SaveBar>
        {level && used === 0 && <button type="button" className={neutral} disabled={busy} onClick={() => run(() => removeLevelAction(level.id))}>{t("clinic.level.archive")}</button>}
        <button type="button" className={primary} disabled={busy || !name.trim()} onClick={() => run(() => saveLevelAction({ id: level?.id, name, permissions }))}>{t("common.save")}</button>
      </SaveBar>
    </>
  );
}
