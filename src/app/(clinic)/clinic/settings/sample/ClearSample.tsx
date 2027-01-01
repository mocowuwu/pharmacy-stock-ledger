"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import { clearSampleAction } from "../../setup-actions";
import type { Result } from "../../result";
import { Refusal } from "../../../_ui/parts";
import { danger } from "../../../_ui/styles";

/** The phrase is typed, never pasted in for them: this cannot be undone. */
export function ClearSample({ phrase }: { phrase: string }) {
  const t = useTranslations();
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState<Result<void> | null>(null);
  const [busy, start] = useTransition();
  if (done?.ok) return <Alert tone="notice">{t("settings.demoWiped")}</Alert>;
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-72"><Field label={t("settings.demoConfirm", { phrase })}><input value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} className={inputClass} /></Field></div>
        <button type="button" className={danger} disabled={busy || typed.trim() !== phrase} onClick={() => start(async () => setDone(await clearSampleAction(typed)))}>{t("settings.demoWipe")}</button>
      </div>
      {done && !done.ok && <Refusal failure={done} />}
    </>
  );
}
