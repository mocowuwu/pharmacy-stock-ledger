"use client";

import { useTranslations } from "next-intl";
import type { DiscountPart } from "@/lib/clinic/discounts";
import type { LineKind } from "@/lib/clinic/enums";
import type { TicketTotals } from "@/lib/clinic/totals";
import { formatMoney } from "@/lib/format/money";
import { lineName } from "../../../_ui/line-name";

export const signed = (value: number) => (value < 0 ? `−${formatMoney(-value)}` : formatMoney(value));

export function Sum({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "text-[0.9375rem] font-bold" : ""}`}>
      <dt className={strong ? "" : "min-w-0 text-muted"}>{label}</dt>
      <dd className="tabular shrink-0">{signed(value)}</dd>
    </div>
  );
}

export type SummaryLine = { key: string; kind: LineKind; name: string; qty: number; amount: number; covered: boolean };

/** Discounts that came by themselves, one line for each kind and name. */
export function discountSums(parts: readonly Pick<DiscountPart, "kind" | "name" | "amount">[]) {
  const sums = new Map<string, { kind: DiscountPart["kind"]; name: string | null; amount: number }>();
  for (const part of parts) {
    const key = `${part.kind}|${part.name ?? ""}`;
    const sum = sums.get(key) ?? { kind: part.kind, name: part.name, amount: 0 };
    sum.amount += part.amount;
    sums.set(key, sum);
  }
  return [...sums.values()];
}

/** The bill: how many of what, what came off, the taxes. The total is the caller's. */
export function BillLines({ lines, parts, totals, named = false }: {
  /** Line by line, as a receipt has it. */
  named?: boolean;
  lines: readonly SummaryLine[];
  parts: readonly Pick<DiscountPart, "kind" | "name" | "amount">[];
  totals: Pick<TicketTotals, "tax" | "extraTaxes">;
}) {
  const t = useTranslations();
  return (
    <>
      {named && lines.map((l) => (
        <div key={l.key} className="flex justify-between gap-3">
          <dt className="min-w-0 text-muted">{lineName(t, l)}{l.qty > 1 ? ` × ${l.qty}` : ""}</dt>
          <dd className="tabular shrink-0">{l.covered ? t("clinic.ticket.prepaid") : formatMoney(l.amount)}</dd>
        </div>
      ))}
      {!named && <div className="flex justify-between gap-3 text-[0.9375rem] text-muted">
        <dt>{t("clinic.checkout.itemCount", { n: lines.reduce((sum, l) => sum + l.qty, 0) })}</dt>
        <dd className="tabular shrink-0">{formatMoney(lines.reduce((sum, l) => sum + (l.covered ? 0 : l.amount), 0))}</dd>
      </div>}
      {!named && [...new Set(lines.map((l) => l.kind))].map((kind) => {
        const of = lines.filter((l) => l.kind === kind);
        return (
          <div key={kind} className="flex justify-between gap-3 pl-2 text-muted">
            <dt className="min-w-0"><span aria-hidden="true" className="mr-1.5 text-accent">•</span>{of.reduce((sum, l) => sum + l.qty, 0)} {t(`clinic.line.${kind}`)}</dt>
            <dd className="tabular shrink-0">{of.every((l) => l.covered) ? t("clinic.ticket.prepaid") : formatMoney(of.reduce((sum, l) => sum + (l.covered ? 0 : l.amount), 0))}</dd>
          </div>
        );
      })}
      {discountSums(parts).map((d) => (
        <Sum key={`${d.kind}-${d.name}`} label={[t(`clinic.discountKind.${d.kind}`), d.name].filter(Boolean).join(": ")} value={-d.amount} />
      ))}
      {(totals.tax > 0 || !named) && <Sum label={t("clinic.checkout.tax")} value={totals.tax} />}
      {totals.extraTaxes.filter((x) => x.amount > 0).map((x) => <Sum key={x.id} label={x.name} value={x.amount} />)}
    </>
  );
}
