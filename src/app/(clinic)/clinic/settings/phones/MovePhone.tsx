"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { inputBase } from "@/app/(clinic)/_ui/form";
import { movePhoneAction } from "../../setup-actions";
import type { Failure } from "../../result";
import { Refusal } from "../../../_ui/parts";

/** Which clinic a phone sells for. It takes its new stock the next time it reaches the server. */
export function MovePhone({ id, name, at, clinics, fixed }: { id: string; name: string; at: string; clinics: Array<{ id: string; name: string }>; fixed: boolean }) {
  const t = useTranslations();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const known = clinics.some((c) => c.id === at);
  if (fixed) return <>{clinics.find((c) => c.id === at)?.name}</>;
  return (
    <>
      <select value={known ? at : ""} disabled={busy} aria-label={`${t("clinic.branch.one")}: ${name}`} onChange={(e) => start(async () => { const r = await movePhoneAction(id, e.target.value); setFailure(r.ok ? null : r); })} className={`${inputBase} max-w-44`}>
        {!known && <option value="" />}
        {clinics.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <Refusal failure={failure} />
    </>
  );
}
