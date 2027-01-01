"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { Failure } from "@/app/(clinic)/clinic/result";
import { Refusal } from "@/app/(clinic)/_ui/parts";
import { primary } from "./_ui/look";
import { openDoorAction } from "./actions";

/** The page's password, for a clinic that only takes bookings from people it gave it to. */
export function Door({ clinic }: { clinic: string | null }) {
  const t = useTranslations();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <form className="m-auto flex w-full max-w-sm flex-col gap-3 pb-24" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await openDoorAction(password, clinic); if (r.ok) router.refresh(); else setFailure(r); }); }}>
      <h1 className="text-2xl font-semibold text-balance">{t("clinic.public.locked")}</h1>
      <p className="text-muted">{t("clinic.public.lockedHint")}</p>
      <Field label={t("clinic.public.pagePassword")}><input type="password" value={password} maxLength={60} autoComplete="off" onChange={(e) => setPassword(e.target.value)} className={inputClass} /></Field>
      <Refusal failure={failure} />
      <button className={primary} disabled={busy || !password}>{t("clinic.public.open")}</button>
    </form>
  );
}
