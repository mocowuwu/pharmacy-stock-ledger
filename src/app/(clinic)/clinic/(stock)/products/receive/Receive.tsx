"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ScanButton } from "@/components/BarcodeScanner";
import { formatExpiry } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import type { Failure } from "../../../result";
import { findProductsAction, receiveAction, scanAction } from "../../../stock-actions";
import { Combo, Picked } from "../../../../_ui/Combo";
import { Check, MoneyInput } from "../../../../_ui/fields";
import { Alert, Field, filled, inputBase, inputClass } from "../../../../_ui/form";
import { Icon } from "../../../../_ui/icons";
import { Panel, Refusal, SaveBar } from "../../../../_ui/parts";
import { column, primary, scanButton } from "../../../../_ui/styles";
import { monthShort } from "../../../../_ui/time";

type Item = { id: string; name: string; unit: string; packSize: number | null };
const EMPTY = { lotNumber: "", expiryMonth: "", expiryYear: "", quantity: "", notes: "" };

/**
 * One box: scan it or pick it, read off its lot and expiry, save, next box.
 * The supplier and the day stay for the whole delivery.
 */
export function Receive({ today, scanning, suppliers, canAddSupplier, initial }: {
  today: string; scanning: boolean; suppliers: Array<{ id: string; name: string }>; canAddSupplier: boolean; initial: Item | null;
}) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [item, setItem] = useState<Item | null>(initial);
  const [form, setForm] = useState(EMPTY);
  const [delivery, setDelivery] = useState({ supplierId: suppliers.length === 1 ? suppliers[0].id : "", receivedDate: today });
  const [exact, setExact] = useState<string | null>(null);
  const [packs, setPacks] = useState(false);
  const [cost, setCost] = useState<number | null>(null);
  const [flags, setFlags] = useState({ isOpening: false, isLegacy: false });
  const [scan, setScan] = useState("");
  const [seen, setSeen] = useState<{ kind: "found" | "unknown" | "unreadable"; code: string | null; name: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const [looking, look] = useTransition();
  const box = useRef<HTMLInputElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const set = (change: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...change }));
  const wrong = (name: string) => { const code = failure?.fields?.[name]; return code ? t(`errors.${code}`) : undefined; };
  const inPacks = packs && item?.packSize != null;

  const lookUp = (raw: string) => look(async () => {
    setScan("");
    if (!raw.trim()) return;
    const r = await scanAction(raw);
    if (!r.ok) return setFailure(r);
    setFailure(null); setDone(null);
    if (r.data.kind === "unreadable") return setSeen({ kind: "unreadable", code: null, name: "" });
    setSeen({ kind: r.data.kind, code: r.data.code, name: r.data.item?.name ?? "" });
    setItem(r.data.item);
    if (r.data.lot) set({ lotNumber: r.data.lot });
    if (r.data.expiry) setExact(r.data.expiry);
  });
  const save = () => start(async () => {
    const r = await receiveAction({
      ...form, ...delivery, itemId: item?.id ?? "", expiryDate: exact ?? "", quantityUnit: inPacks ? "pack" : "unit", packSize: String(item?.packSize ?? ""), unitCost: String(cost ?? ""),
      isOpening: flags.isOpening ? "true" : "", isLegacy: flags.isLegacy ? "true" : "",
    }, seen?.kind === "unknown" ? seen.code : null);
    if (!r.ok) return setFailure(r);
    setFailure(null);
    setDone(t("receive.saved", { qty: r.data.qty, unit: item!.unit, name: item!.name }));
    // Everything about this box goes; whose delivery it is and the day stay.
    setItem(null); setForm(EMPTY); setExact(null); setCost(null); setSeen(null); setPacks(false);
    top.current?.scrollIntoView({ block: "start" });
    box.current?.focus({ preventScroll: true });
  });

  if (suppliers.length === 0) {
    return <p className="px-4 py-10 text-center text-sm text-muted sm:px-6">{t("receive.needSuppliers")} {canAddSupplier && <Link href="/clinic/products/suppliers" className="font-medium text-accent hover:underline">{t("suppliers.new")}</Link>}</p>;
  }
  return (
    <div ref={top} className={`${column} scroll-mt-20 md:mx-0 md:px-8`}>
      {done && <div role="status"><Alert tone="notice">{done}</Alert></div>}
      <Panel title={t("clinic.stock.theBox")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
          {scanning && (
            <div className="flex flex-col gap-1.5">
              <div className="flex gap-2">
                <span className="relative flex min-w-0 flex-1">
                  <Icon name="search" size={18} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2" />
                  <input
                    ref={box} value={scan} onChange={(e) => setScan(e.target.value)} aria-label={t("receive.scan")} placeholder={t("receive.scan")} autoComplete="off" autoFocus={!initial}
                    // A scanner types the code and presses Enter; that looks the box up and saves nothing.
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); lookUp(scan); } }}
                    className={`${filled} w-full pl-9 ${looking ? "opacity-70" : ""}`}
                  />
                </span>
                <ScanButton onScan={lookUp} className={scanButton} />
              </div>
              <p role="status" className={`text-sm ${seen?.kind === "unreadable" ? "text-critical" : seen?.kind === "unknown" ? "text-warning-ink" : "text-muted"}`}>
                {seen ? t(`receive.${{ found: "scanFound", unknown: "scanUnknown", unreadable: "scanUnreadable" }[seen.kind]}`, { name: seen.name }) : t("receive.scanHint")}
              </p>
            </div>
          )}
          <Field label={t("receive.item")} required error={wrong("itemId")}>
            {item ? <Picked onClear={() => setItem(null)} label={t("clinic.clear")}>{item.name}</Picked> : (
              <Combo
                label={t("receive.item")} placeholder={t("clinic.product.search")}
                find={async (text) => { const r = await findProductsAction(text); return r.ok ? r.data.map((p) => ({ id: p.id, name: p.name, note: [p.brand, p.code].filter(Boolean).join(" · "), end: `${p.onHand} ${p.unit}`, item: p })) : []; }}
                onPick={(c) => { const p = (c as typeof c & { item: Item }).item; setItem({ id: p.id, name: p.name, unit: p.unit, packSize: p.packSize }); }}
              />
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("receive.lot")} hint={t("receive.lotHint")} required={!flags.isLegacy} error={wrong("lotNumber")}>
              <input value={form.lotNumber} onChange={(e) => set({ lotNumber: e.target.value })} maxLength={64} autoComplete="off" className={inputClass} />
            </Field>
            <Field label={t("receive.expiry")} hint={exact ? undefined : t("receive.expiryHint")} required error={wrong("expiryMonth")}>
              {exact ? <Picked onClear={() => setExact(null)} label={t("clinic.clear")}><span className="tabular">{formatExpiry(exact, locale)}</span></Picked> : (
                <span className="flex gap-2">
                  <select value={form.expiryMonth} onChange={(e) => set({ expiryMonth: e.target.value })} aria-label={t("receive.expiryMonth")} className={`${inputBase} min-w-0 flex-1`}>
                    <option value="">{t("receive.expiryMonth")}</option>
                    {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{monthShort(`2026-${String(i + 1).padStart(2, "0")}-01`, locale)}</option>)}
                  </select>
                  <input value={form.expiryYear} onChange={(e) => set({ expiryYear: e.target.value.replace(/\D/gu, "").slice(0, 4) })} inputMode="numeric" placeholder={t("receive.expiryYear")} aria-label={t("receive.expiryYear")} className={`${inputBase} tabular w-24`} />
                </span>
              )}
            </Field>
            <Field label={t("receive.quantity")} required error={wrong("quantity")} hint={inPacks ? `1 ${t("receive.inPacks")} = ${item!.packSize} ${item!.unit}` : undefined}>
              <span className="flex gap-2">
                <input value={form.quantity} onChange={(e) => set({ quantity: e.target.value.replace(/\D/gu, "").slice(0, 7) })} inputMode="numeric" aria-label={t("receive.quantity")} className={`${inputBase} tabular w-28 min-w-0 text-right`} />
                <select value={inPacks ? "pack" : "unit"} onChange={(e) => setPacks(e.target.value === "pack")} aria-label={t("items.unit")} className={`${inputBase} min-w-0 flex-1`}>
                  <option value="unit">{item?.unit ?? t("receive.inUnits")}</option>
                  <option value="pack" disabled={!item?.packSize}>{t("receive.inPacks")}{item?.packSize ? ` (${item.packSize})` : ""}</option>
                </select>
              </span>
            </Field>
            <Field label={t("receive.unitCost")} error={wrong("unitCost")} hint={inPacks && cost ? `${t("receive.costPerPack")} ${formatMoney(Math.round(cost / item!.packSize!))}` : t(inPacks ? "receive.costPerPack" : "receive.costPerUnit")}>
              <MoneyInput value={cost} onChange={setCost} label={t("receive.unitCost")} />
            </Field>
          </div>
        </div>
      </Panel>
      <Panel title={t("clinic.stock.theDelivery")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("receive.supplier")} required error={wrong("supplierId")}>
              <select value={delivery.supplierId} onChange={(e) => setDelivery({ ...delivery, supplierId: e.target.value })} className={inputClass}>
                <option value="">{t("clinic.stock.choose")}</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label={t("receive.receivedDate")}><input type="date" max={today} value={delivery.receivedDate} onChange={(e) => setDelivery({ ...delivery, receivedDate: e.target.value })} className={inputClass} /></Field>
          </div>
          <Field label={t("receive.notes")}><input value={form.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={500} className={inputClass} /></Field>
          <div>
            <Check checked={flags.isOpening} onChange={(isOpening) => setFlags({ ...flags, isOpening })}>{t("receive.opening")} <span className="block text-muted">{t("receive.openingHint")}</span></Check>
            <Check checked={flags.isLegacy} onChange={(isLegacy) => setFlags({ ...flags, isLegacy })}>{t("receive.legacy")} <span className="block text-muted">{t("receive.legacyHint")}</span></Check>
          </div>
        </div>
      </Panel>
      <Refusal failure={failure} />
      <SaveBar><button type="button" className={primary} disabled={busy || !item} onClick={save}>{t("receive.submit")}</button></SaveBar>
    </div>
  );
}
