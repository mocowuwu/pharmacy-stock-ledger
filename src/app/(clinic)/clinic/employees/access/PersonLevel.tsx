"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { inputBase } from "@/app/(clinic)/_ui/form";
import { assignLevelAction } from "../../actions";
import type { Failure } from "../../result";
import { Refusal } from "../../../_ui/parts";

/** Somebody's level, changed as it is chosen. "Customize" leaves them the permissions they have. */
export function PersonLevel({ person, levels }: { person: { id: string; name: string; levelId: string | null }; levels: Array<{ id: string; name: string }> }) {
  const t = useTranslations();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <>
      <select
        value={person.levelId ?? ""} disabled={busy} aria-label={t("clinic.level.levelOf", { name: person.name })} className={`w-56 max-w-full ${inputBase}`}
        onChange={(e) => { const levelId = e.target.value || null; start(async () => { const r = await assignLevelAction({ userId: person.id, levelId }); setFailure(r.ok ? null : r); }); }}
      >
        <option value="">{t("clinic.level.customize")}</option>
        {levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
      <Refusal failure={failure} />
    </>
  );
}
