"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../result";
import { productStatusAction } from "../../stock-actions";
import { plain } from "../../../_ui/styles";

/** Out of the lists and off the till, with its history kept. */
export function Archive({ id, archived }: { id: string; archived: boolean }) {
  const t = useTranslations();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <span className="inline-flex flex-col items-end">
      <button type="button" className={plain} disabled={busy} onClick={() => start(async () => { const r = await productStatusAction(id, !archived); setFailure(r.ok ? null : r); })}>{t(archived ? "items.restore" : "items.archive")}</button>
      {failure && <span role="alert" className="text-xs text-critical">{t(failure.error, failure.detail)}</span>}
    </span>
  );
}
