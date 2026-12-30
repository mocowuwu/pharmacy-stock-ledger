"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "@/app/(clinic)/clinic/result";
import { Refusal } from "@/app/(clinic)/_ui/parts";
import { outline, primary } from "../../_ui/look";
import { stopAction } from "../../actions";

export function Stop({ token, brand, stopped: before }: { token: string; brand: string; stopped: boolean }) {
  const t = useTranslations();
  const [stopped, setStopped] = useState(before);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const change = (stop: boolean) => start(async () => { const r = await stopAction(token, stop); if (r.ok) { setStopped(stop); setFailure(null); } else setFailure(r); });
  return (
    <div className="m-auto flex max-w-md flex-col items-center gap-3 pb-24 text-center">
      <h1 className="text-2xl font-semibold text-balance" role="status">{t(stopped ? "clinic.stop.done" : "clinic.stop.ask", { clinic: brand })}</h1>
      <p className="text-muted">{t("clinic.stop.hint")}</p>
      <button type="button" className={stopped ? outline : primary} disabled={busy} onClick={() => change(!stopped)}>{t(stopped ? "clinic.stop.undo" : "clinic.stop.button")}</button>
      <Refusal failure={failure} />
    </div>
  );
}
