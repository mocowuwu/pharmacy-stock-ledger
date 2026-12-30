"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { inputBase } from "@/app/(clinic)/_ui/form";
import { Icon } from "./icons";
import { outline } from "./styles";

/** Something to paste elsewhere. Where the browser has no clipboard, the text is selected instead. */
export function CopyLine({ label, value, rows = 1 }: { label: string; value: string; rows?: number }) {
  const t = useTranslations();
  const [copied, setCopied] = useState(false);
  const copy = async (field: HTMLTextAreaElement | null) => {
    field?.select();
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* left selected, to copy by hand */ }
  };
  return (
    <div className="flex items-start gap-2">
      <textarea readOnly rows={rows} value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} className={`min-w-0 flex-1 resize-none font-mono break-all ${inputBase}`} />
      <button type="button" className={outline} onClick={(e) => void copy(e.currentTarget.parentElement?.querySelector("textarea") ?? null)}><Icon name={copied ? "check" : "copy"} size={18} /> {t(copied ? "clinic.copied" : "clinic.copy")}</button>
    </div>
  );
}
