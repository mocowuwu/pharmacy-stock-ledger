"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import { searchOrderItemsAction } from "../actions";

export type FoundItem = { id: string; name: string; brand: string | null; unit: string; onHand: number; unitCost: number; price: number; barcode: string };

/** Finds pharmacy items by name, brand or code. */
export function ItemSearch({ onPick }: { onPick: (item: FoundItem) => void }) {
  const t = useTranslations();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<FoundItem[]>([]);
  const latest = useRef(0);
  useEffect(() => {
    const run = ++latest.current;
    const text = query.trim();
    const timer = setTimeout(async () => {
      const result = text.length >= 2 ? await searchOrderItemsAction(text) : null;
      if (run === latest.current) setFound(result?.ok ? result.data : []);
    }, 200);
    return () => clearTimeout(timer);
  }, [query]);
  return (
    <>
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("clinic.pick.product")} aria-label={t("clinic.pick.product")} className={inputClass} />
      {found.length > 0 && (
        <ul className="mt-1 max-h-64 divide-y divide-rule overflow-y-auto rounded border border-line">
          {found.map((i) => (
            <li key={i.id}><button type="button" onClick={() => { onPick(i); setQuery(""); }} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 text-left text-sm hover:bg-accent-soft"><span className="truncate">{i.name}{i.brand && <span className="text-muted"> · {i.brand}</span>}</span><span className="tabular shrink-0 text-muted">{t("clinic.order.left", { n: i.onHand, unit: i.unit })}</span></button></li>
          ))}
        </ul>
      )}
    </>
  );
}
