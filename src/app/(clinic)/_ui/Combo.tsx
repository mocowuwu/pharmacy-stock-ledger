"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { filled, inputClass } from "./form";
import { Icon } from "./icons";

export type Choice = { id: string; name: string; note?: ReactNode; end?: ReactNode; group?: string; disabled?: boolean };

/**
 * Type and pick: the way the clinic chooses a client, a service or a product.
 * A list that is here already opens as soon as the field is entered; `find`
 * asks the server, from the second letter.
 */
export function Combo({ label, placeholder, options, find, onPick, grey = false, autoFocus = false }: {
  label: string;
  placeholder: string;
  options?: readonly Choice[];
  find?: (text: string) => Promise<Choice[]>;
  onPick: (choice: Choice) => void;
  /** On grey with a magnifier, as the search over a list of lines. */
  grey?: boolean;
  autoFocus?: boolean;
}) {
  const t = useTranslations();
  const id = useId();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [found, setFound] = useState<{ text: string; list: Choice[] }>({ text: "", list: [] });
  const finder = useRef(find);
  const list = useRef<HTMLUListElement>(null);
  /** Enter came before the answer did, as it does from a barcode scanner. */
  const hurry = useRef(false);
  useEffect(() => { finder.current = find; });
  const pick = (choice: Choice | undefined) => {
    if (!choice || choice.disabled) return;
    onPick(choice);
    setText("");
    setOpen(false);
  };
  const answered = useEffectEvent((result: Choice[]) => {
    if (hurry.current && result.length === 1) pick(result[0]);
    hurry.current = false;
  });
  const asked = text.trim();
  const remote = find != null;
  useEffect(() => {
    if (!remote || asked.length < 2) return;
    let live = true;
    const timer = setTimeout(async () => {
      const result = await finder.current!(asked);
      // A slow answer to an earlier keystroke must not replace a later one.
      if (!live) return;
      setFound({ text: asked, list: result });
      answered(result);
    }, 160);
    return () => { live = false; clearTimeout(timer); };
  }, [asked, remote]);

  const words = asked.toLowerCase().split(/\s+/u).filter(Boolean);
  const local = (options ?? []).filter((o) => words.every((w) => `${o.name} ${o.group ?? ""}`.toLowerCase().includes(w)));
  const shown = remote && asked.length >= 2 ? [...local.slice(0, 12), ...found.list] : local;
  const waiting = remote && asked.length >= 2 && found.text !== asked;
  const show = open && (options != null || asked.length >= 2);
  const move = (by: number) => {
    setOpen(true);
    const next = Math.max(0, Math.min(shown.length - 1, at + by));
    setAt(next);
    list.current?.querySelector(`[data-at="${next}"]`)?.scrollIntoView({ block: "nearest" });
  };
  return (
    <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      {grey && <Icon name="search" size={18} className="pointer-events-none absolute top-1/2 left-2.5 z-[1] -translate-y-1/2" />}
      <input
        type="text" role="combobox" aria-expanded={show} aria-controls={id} aria-autocomplete="list" aria-label={label}
        aria-activedescendant={show && shown[at] ? `${id}-${at}` : undefined}
        autoComplete="off" autoFocus={autoFocus} value={text} placeholder={placeholder}
        className={grey ? `${filled} w-full pl-9` : inputClass}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onChange={(e) => { setText(e.target.value); setAt(0); setOpen(true); hurry.current = false; }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); move(open ? 1 : 0); }
          else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
          else if (e.key === "Enter" && show) {
            e.preventDefault();
            // What is listed answers the last question, not this one.
            if (waiting && local.length === 0) hurry.current = true;
            else pick(shown[at]);
          }
          // Closes the list; the window behind it takes the next one.
          else if (e.key === "Escape" && show && shown.length > 0) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
        }}
      />
      {show && (
        <ul ref={list} id={id} role="listbox" aria-label={label} className="absolute inset-x-0 top-full z-20 mt-0.5 max-h-72 overflow-y-auto rounded-sm border border-line bg-surface py-1 shadow-[var(--shadow-pop)]">
          {shown.map((o, i) => (
            <li key={o.id} role="presentation">
              {o.group && o.group !== shown[i - 1]?.group && <p className="px-3 pt-2 pb-0.5 text-xs text-muted">{o.group}</p>}
              <button
                type="button" role="option" id={`${id}-${i}`} data-at={i} aria-selected={i === at} tabIndex={-1} disabled={o.disabled}
                // The field keeps the cursor, so the list does not close before the click lands.
                onPointerDown={(e) => { if (e.pointerType === "mouse") e.preventDefault(); }}
                onClick={() => pick(o)}
                className={`flex min-h-11 w-full items-center justify-between gap-3 px-3 py-1 text-left text-sm disabled:opacity-50 pointer-fine:min-h-9 ${i === at ? "bg-accent-soft" : "hover:bg-surface-2"}`}
              >
                <span className="min-w-0"><span className="block truncate">{o.name}</span>{o.note && <span className="block truncate text-xs text-muted">{o.note}</span>}</span>
                {o.end && <span className="tabular shrink-0 text-muted">{o.end}</span>}
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="px-3 py-2 text-sm text-muted">{t(waiting ? "common.loading" : "clinic.checkout.noMatch")}</li>}
        </ul>
      )}
    </div>
  );
}

/** What was chosen, standing in the field, with an X to choose again. */
export function Picked({ children, onClear, label }: { children: ReactNode; onClear?: () => void; label: string }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-2 rounded border border-field bg-surface pl-2.5 text-sm pointer-fine:min-h-9">
      <span className="min-w-0 truncate">{children}</span>
      {onClear && (
        <button type="button" aria-label={label} title={label} onClick={onClear} className="flex h-10 w-10 shrink-0 items-center justify-center text-muted hover:text-foreground pointer-fine:h-8 pointer-fine:w-8">
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}
