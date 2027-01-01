"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { filled } from "@/app/(clinic)/_ui/form";
import { Check } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";

/** Whose columns to show. Nobody ticked means everybody. */
export function PeopleFilter({ people, chosen, onChange }: { people: Array<{ id: string; name: string }>; chosen: string[]; onChange: (ids: string[]) => void }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const names = people.filter((p) => chosen.includes(p.id)).map((p) => p.name);
  return (
    <div ref={box} className="relative" onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`${filled} flex w-full items-center sm:w-44 justify-between gap-2 text-left`}>
        <span className="truncate">{names.length === 0 ? t("clinic.book.allEmployees") : names.length === 1 ? names[0] : `${names[0]} (+${names.length - 1})`}</span>
        <Icon name="down" size={16} className="shrink-0" />
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-0.5 max-h-80 w-60 overflow-y-auto rounded-sm border border-line bg-surface px-3 py-1 shadow-[var(--shadow-pop)]">
          <Check checked={chosen.length === 0} onChange={() => onChange([])}>{t("clinic.book.allEmployees")}</Check>
          {people.map((p) => (
            <Check
              key={p.id} checked={chosen.includes(p.id)}
              onChange={(on) => {
                const next = on ? [...chosen, p.id] : chosen.filter((id) => id !== p.id);
                onChange(next.length === people.length ? [] : next);
              }}
            >
              {p.name}
            </Check>
          ))}
        </div>
      )}
    </div>
  );
}
