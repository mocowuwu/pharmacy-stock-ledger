"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { ClinicOptions, OptionSection } from "@/lib/clinic/options";
import { saveOptionAction } from "../clinic/actions";
import type { Failure } from "../clinic/result";
import { Refusal, SaveBar } from "./parts";
import { primary } from "./styles";

/** One group of settings: its cards, and the one Save under them. */
export function OptionForm<K extends OptionSection>({ section, initial, children }: {
  section: K; initial: ClinicOptions[K];
  children: (value: ClinicOptions[K], set: (change: Partial<ClinicOptions[K]>) => void) => ReactNode;
}) {
  const [value, setValue] = useState(initial);
  const [dirty, setDirty] = useState(false);
  return (
    <>
      {children(value, (change) => { setValue((v) => ({ ...v, ...change })); setDirty(true); })}
      <SaveLine dirty={dirty} save={() => saveOptionAction(section, value)} onSaved={() => setDirty(false)} />
    </>
  );
}

/** Save at the bottom of a screen of settings, which stays on the screen and says so once it is done. */
export function SaveLine({ dirty, save, onSaved, disabled = false }: { dirty: boolean; save: () => Promise<{ ok: true } | Failure>; onSaved?: () => void; disabled?: boolean }) {
  const t = useTranslations();
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <>
      <Refusal failure={failure} />
      <SaveBar>
        <span role="status" className="text-sm text-muted">{saved && !dirty ? t("clinic.saved") : ""}</span>
        <button type="button" className={primary} disabled={busy || !dirty || disabled} onClick={() => start(async () => { const r = await save(); setFailure(r.ok ? null : r); setSaved(r.ok); if (r.ok) onSaved?.(); })}>{t("common.save")}</button>
      </SaveBar>
    </>
  );
}
