"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { checkout, findForSale, type Candidate, type CheckoutState } from "@/app/(app)/sell/actions";
import { ScanButton } from "@/components/BarcodeScanner";
import { formatExpiry } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { saleTotals, type TotalsTax } from "@/lib/stock/totals";
import { Combo } from "../../_ui/Combo";
import { MoneyInput } from "../../_ui/fields";
import { Alert, Field, inputBase, inputClass } from "../../_ui/form";
import { Icon } from "../../_ui/icons";
import { Panel } from "../../_ui/parts";
import { iconButton, outline, primary, scanButton } from "../../_ui/styles";
import { CheckoutBody } from "../checkout/_parts/Frame";
import { Sum } from "../checkout/_parts/Summary";

type Line = Candidate & { qty: number; unitPrice: number; batchId: string | null; reason: string };

/** What `createSale` lists when it refuses a basket as `price_changed`. */
const changed = (state: CheckoutState) => (state.detail?.items ?? []) as Array<{ itemId: string; name: string; price: number }>;

const METHODS = ["tunai", "kartu_debit", "kartu_kredit", "qris", "transfer", "lainnya"] as const;

export function Till({ tax, scanning, may }: {
  tax: TotalsTax;
  /** Whether to offer the camera and speak of scanning. A scanner on a cable just types. */
  scanning: boolean;
  may: { discount: boolean; price: boolean; batch: boolean };
}) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const found = useRef<Candidate[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [method, setMethod] = useState<(typeof METHODS)[number]>("tunai");
  const [discount, setDiscount] = useState<number | null>(null);
  const [tendered, setTendered] = useState<number | null>(null);
  const [state, setState] = useState<CheckoutState>({});
  const [unknown, setUnknown] = useState<string | null>(null);
  const [busy, start] = useTransition();

  // Shown for the customer; the server works it out again, with the same sum, when the sale is made.
  const totals = saleTotals(lines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, taxExempt: l.taxExempt })), discount ?? 0, tax);
  const change = method === "tunai" && tendered != null ? tendered - totals.total : null;
  const selling = lines.filter((l) => l.qty > 0);
  const ready = selling.length > 0 && lines.every((l) => l.qty <= l.onHand) && !busy;

  const add = (item: Candidate) => {
    setUnknown(null);
    setLines((now) => now.some((l) => l.id === item.id)
      ? now.map((l) => (l.id === item.id ? { ...l, qty: Math.min(l.qty + 1, l.onHand) } : l))
      : [...now, { ...item, qty: 1, unitPrice: item.price, batchId: null, reason: "" }]);
  };
  const edit = (id: string, change: Partial<Line>) => setLines((now) => now.map((l) => (l.id === id ? { ...l, ...change } : l)));
  /** One box, held up to the camera: exactly one product, or it says so. */
  const scan = async (code: string) => {
    const hits = await findForSale(code);
    if (hits.length === 1 && hits[0].onHand > 0) add(hits[0]);
    else setUnknown(code);
  };
  const stock = (c: Candidate) =>
    c.onHand > 0 ? t("sell.available", { qty: `${c.onHand} ${c.unit}` }) : c.expiredUnits > 0 ? t("sell.expiredOnly", { qty: c.expiredUnits }) : t("sell.outOfStock");
  const lot = (b: Candidate["batches"][number]) => `${b.lotNumber ?? t("stock.legacyLot")} · ${formatExpiry(b.expiryDate, locale)}`;

  const complete = () => {
    setState({});
    start(async () => {
      const result = await checkout({
        lines: selling.map((l) => ({ itemId: l.id, qty: l.qty, unitPrice: l.unitPrice, preferBatchId: l.batchId, overrideReason: l.reason.trim() || null })),
        paymentMethod: method, discount: totals.discount, tendered: method === "tunai" ? tendered : null,
      });
      setState(result);
      // The till's price box is locked for a cashier who may not change prices, so the new price is put in for them.
      if (result.error === "price_changed") {
        const now = new Map(changed(result).map((c) => [c.itemId, c.price]));
        setLines((current) => current.map((l) => (now.has(l.id) ? { ...l, price: now.get(l.id)!, unitPrice: now.get(l.id)! } : l)));
      }
      if (result.done) { setLines([]); setDiscount(null); setTendered(null); }
    });
  };

  if (state.done) {
    const { saleNumber, total, change: back, saleId } = state.done;
    return (
      <div className="mx-auto flex w-full max-w-md flex-col p-3 sm:py-10">
        <Panel>
          <div role="status" className="flex flex-col items-center gap-2 px-5 py-8 text-center">
            <Icon name="check" size={34} className="text-accent" />
            <p>{t("sell.completed", { number: saleNumber })}</p>
            <p className="tabular text-3xl">{formatMoney(total)}</p>
            {back != null && <p className="tabular">{t("sell.change")}: <b>{formatMoney(back)}</b></p>}
            <div className="mt-4 flex w-full flex-col gap-2.5 sm:flex-row sm:justify-center">
              <button type="button" autoFocus className={primary} onClick={() => setState({})}>{t("sell.newSale")}</button>
              <Link href={`/clinic/products/sales/${saleId}`} className={outline}>{t("sell.viewReceipt")}</Link>
            </div>
          </div>
        </Panel>
      </div>
    );
  }

  return (
    <CheckoutBody
      side={
        <>
          <dl className="flex flex-col gap-2 text-sm">
            <Sum label={t("sell.subtotal")} value={totals.subtotal} />
            {may.discount && (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">{t("sell.discount")}</dt>
                <dd className="w-32"><MoneyInput value={discount} onChange={setDiscount} label={t("sell.discount")} /></dd>
              </div>
            )}
            {tax && <Sum label={`${t("sell.tax")} ${(tax.rateBps / 100).toFixed(0)}%`} value={totals.taxAmount} />}
            <div className="border-t border-rule pt-2"><Sum label={t("sell.total")} value={totals.total} strong /></div>
          </dl>
          <Field label={t("sell.paymentMethod")}>
            <select value={method} onChange={(e) => setMethod(e.target.value as typeof method)} className={inputClass}>{METHODS.map((m) => <option key={m} value={m}>{t(`paymentMethod.${m}`)}</option>)}</select>
          </Field>
          {method === "tunai" && (
            <div>
              <Field label={t("sell.tendered")}><MoneyInput value={tendered} onChange={setTendered} label={t("sell.tendered")} /></Field>
              {change != null && <p className={`tabular mt-1.5 text-sm ${change < 0 ? "text-critical" : ""}`}>{change < 0 ? t("clinic.till.short", { amount: formatMoney(-change) }) : <>{t("sell.change")}: <b>{formatMoney(change)}</b></>}</p>}
            </div>
          )}
          {state.error && (
            <Alert>
              {state.error === "insufficient_stock" && state.detail
                ? t("errors.not_enough", { item: String(state.detail.item ?? ""), short: String(state.detail.short ?? "") })
                : state.error === "price_changed"
                  ? t("errors.price_changed", { items: changed(state).map((c) => c.name).join(", ") })
                  : t(`errors.${state.error}`, { item: String(state.detail?.item ?? "") })}
            </Alert>
          )}
          {/* At the foot of a phone's screen, over the menu bar, however long the basket is. */}
          <div className="max-lg:sticky max-lg:bottom-[calc(4rem+env(safe-area-inset-bottom))] max-lg:-mx-5 max-lg:-mb-5 max-lg:border-t max-lg:border-line max-lg:bg-surface max-lg:p-3 md:max-lg:bottom-0">
            <button type="button" className={`${primary} w-full`} disabled={!ready} onClick={complete}>{busy ? t("sell.processing") : `${t("sell.checkout")} · ${formatMoney(totals.total)}`}</button>
          </div>
        </>
      }
    >
      <Panel>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
          <div className="min-w-0 flex-1 basis-64">
            <Combo
              grey autoFocus label={t(scanning ? "sell.search" : "sell.searchNoScan")} placeholder={t(scanning ? "sell.search" : "sell.searchNoScan")}
              find={async (text) => {
                found.current = await findForSale(text);
                return found.current.map((c) => ({ id: c.id, name: c.name, note: `${c.code} · ${stock(c)}`, end: formatMoney(c.price), disabled: c.onHand === 0 }));
              }}
              onPick={(choice) => { const hit = found.current.find((c) => c.id === choice.id); if (hit) add(hit); }}
            />
          </div>
          {scanning && <ScanButton onScan={(code) => void scan(code)} className={scanButton} />}
          {unknown && <p role="status" className="w-full text-sm text-critical">{t("clinic.checkout.scanUnknown", { code: unknown })}</p>}
        </div>
      </Panel>
      <Panel title={t("sell.basket")}>
        {lines.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">{t("sell.emptyBasket")}</p> : (
          <ul className="divide-y divide-rule border-t border-rule">
            {lines.map((line) => (
              <li key={line.id} className="flex flex-col gap-2 px-5 py-3 text-sm">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1"><p className="font-medium">{line.name}</p><p className="text-xs text-muted">{stock(line)}</p></div>
                  <span className="tabular shrink-0 pt-0.5 font-medium">{formatMoney(line.qty * line.unitPrice)}</span>
                  <button type="button" className={`${iconButton} -mt-2 -mr-2 pointer-fine:-mt-1`} aria-label={`${t("sell.remove")}: ${line.name}`} onClick={() => setLines((now) => now.filter((l) => l.id !== line.id))}><Icon name="close" size={16} /></button>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="flex items-center gap-1">
                    <button type="button" className={iconButton} aria-label={`${t("sell.decrease")}: ${line.name}`} disabled={line.qty === 0} onClick={() => edit(line.id, { qty: line.qty - 1 })}><Icon name="minus" size={16} /></button>
                    {/* It may stand empty while somebody types; a line at zero is simply not part of the sale. */}
                    <input
                      inputMode="numeric" value={line.qty || ""} aria-label={`${t("sell.qty")}: ${line.name}`} className={`tabular w-20 text-center ${inputBase}`}
                      onChange={(e) => edit(line.id, { qty: Number(e.target.value.replace(/\D/gu, "").slice(0, 7)) })}
                    />
                    <button type="button" className={iconButton} aria-label={`${t("sell.increase")}: ${line.name}`} onClick={() => edit(line.id, { qty: line.qty + 1 })}><Icon name="plus" size={16} /></button>
                  </div>
                  <span className="flex items-center gap-2"><span className="text-muted">{t("common.price")}</span><MoneyInput key={line.price} value={line.unitPrice} disabled={!may.price} onChange={(price) => edit(line.id, { unitPrice: price ?? 0 })} label={`${t("common.price")}: ${line.name}`} className="w-32" /></span>
                  {/* Which box is about to leave, to be checked against the one in hand. */}
                  {may.batch && line.batches.length > 1 ? (
                    <select value={line.batchId ?? ""} aria-label={`${t("sell.batch")}: ${line.name}`} className={`tabular ${inputBase} max-w-full min-w-0`} onChange={(e) => edit(line.id, { batchId: e.target.value || null })}>
                      <option value="">{lot(line.batches[0])}</option>
                      {line.batches.slice(1).map((b) => <option key={b.id} value={b.id}>{lot(b)} ({b.qty})</option>)}
                    </select>
                  ) : line.batches[0] && <span className="tabular text-muted">{t("sell.batch")}: {lot(line.batches[0])}</span>}
                </div>
                {line.qty > line.onHand && <p role="alert" className="text-critical">{t("sell.exceedsStock", { qty: line.onHand, unit: line.unit })}</p>}
                {line.batchId && <input value={line.reason} maxLength={200} aria-label={t("sell.overrideReason")} placeholder={t("sell.overrideReason")} onChange={(e) => edit(line.id, { reason: e.target.value })} className={`${inputClass} max-w-md`} />}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </CheckoutBody>
  );
}
