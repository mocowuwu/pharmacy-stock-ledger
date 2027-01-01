"use client";

import { useState } from "react";

/** Initials in a circle: a face for a name in a list, never a photo. */
export function Avatar({ name, muted = false, size = "md" }: { name: string; muted?: boolean; size?: "md" | "lg" }) {
  const parts = name.trim().split(/\s+/u).filter(Boolean);
  // Balinese names open with a birth-order title (Ni, I, Putu, Made...) that
  // half the staff share, so the last two words tell people apart better.
  const letters = (parts.length > 1 ? parts.slice(-2) : parts).map((p) => p[0]?.toUpperCase() ?? "").join("");
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${
        size === "lg" ? "h-14 w-14 text-lg" : "h-10 w-10 text-sm"
      } ${muted ? "bg-surface-2 text-faint" : "bg-accent-soft text-accent"}`}
    >
      {letters}
    </span>
  );
}

/** A value to hand on -- a link, a code -- with a button that copies it. */
export function CopyField({ value, copyLabel, copiedLabel }: { value: string; copyLabel: string; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Plain HTTP has no clipboard API: select the text so a long-press copies it.
      const range = document.createRange();
      const node = document.getElementById(`copy-${value.length}`);
      if (!node) return;
      range.selectNodeContents(node);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }
  return (
    <div className="flex min-w-0 items-stretch overflow-hidden rounded-xl border border-rule bg-surface">
      <code id={`copy-${value.length}`} className="min-w-0 flex-1 truncate px-3.5 py-3 font-mono text-sm select-all">
        {value}
      </code>
      <button
        type="button"
        onClick={copy}
        className="min-h-11 shrink-0 border-l border-rule px-4 text-sm font-medium text-accent hover:bg-accent-soft"
      >
        {copied ? copiedLabel : copyLabel}
      </button>
    </div>
  );
}

/**
 * A note with the usual answers one tap away. The note is still the owner's
 * words -- a chip only fills the field, which they can change before sending.
 */
export function NoteWithPresets({
  name,
  presets,
  placeholder,
  required = false,
  maxLength,
}: {
  name: string;
  presets: string[];
  placeholder: string;
  required?: boolean;
  maxLength: number;
}) {
  const [value, setValue] = useState("");
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      {presets.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setValue(p)}
              className={`min-h-9 rounded-full border px-3 text-xs font-medium transition-colors ${
                value === p ? "border-accent bg-accent-soft text-accent" : "border-rule text-muted hover:text-accent"
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      )}
      <input
        name={name}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        required={required}
        maxLength={maxLength}
        placeholder={placeholder}
        className="w-full rounded-lg border border-rule bg-surface px-3.5 py-2.5 text-base outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--ring)]"
      />
    </div>
  );
}
