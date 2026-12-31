"use client";

import { useRef } from "react";
import { Icon } from "./icons";
import { outline } from "./styles";

/** A button that asks for a spreadsheet. The browser's own file field cannot be drawn like the rest of the page. */
export function FilePick({ label, busy, onPick }: { label: string; busy: boolean; onPick: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input} type="file" hidden aria-label={label} accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        // Emptied so that choosing the same file again, corrected, is noticed.
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) onPick(file); }}
      />
      <button type="button" className={outline} disabled={busy} onClick={() => input.current?.click()}><Icon name="import" size={18} /> {label}</button>
    </>
  );
}
