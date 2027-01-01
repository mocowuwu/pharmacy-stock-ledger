"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { archiveAction } from "../clinic/actions";
import type { Failure } from "../clinic/result";
import { plain } from "./styles";

/** Puts something away, or brings it back. Nothing here is ever deleted. */
export function ArchiveButton({ kind, id, archived }: { kind: Parameters<typeof archiveAction>[0]; id: string; archived: boolean }) {
  const t = useTranslations();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button" className={plain} disabled={busy}
        onClick={() => start(async () => { const r = await archiveAction(kind, id, !archived); setFailure(r.ok ? null : r); })}
      >
        {t(archived ? "clinic.client.restore" : "clinic.catalogue.archive")}
      </button>
      {failure && <span role="alert" className="max-w-56 text-right text-xs text-critical">{t(failure.error, failure.detail)}</span>}
    </span>
  );
}
