import { saleTotals, type TotalsTax } from "@/lib/stock/totals";
import { applyRateBps } from "@/lib/format/money";
import { spread } from "./discounts";
import type { ExtraTax, LineKind } from "./enums";

/**
 * What a ticket comes to.
 *
 * One function for the checkout screen and the server, like the till's. The
 * products on a ticket are a pharmacy sale, so their part is computed exactly
 * as `commitSale` will: same function, same discount spread. Services,
 * packages and memberships are taxed on what each line comes to after its own
 * discount. Gift cards and account credit are money changing pockets, not a
 * sale: they add to what is paid and never carry tax or count as revenue.
 *
 * The clinic's own taxes come on top of the net price of the services that
 * carry them, and never on PPN: a tax on a tax is nobody's intention.
 */
export type TicketLineAmounts = {
  kind: LineKind;
  qty: number;
  unitPrice: number;
  discount: number;
  taxable: boolean;
  extraTaxes?: readonly ExtraTax[];
};

export type TicketTotals = {
  /** Services, packages and memberships, after discount, before any tax added on top. */
  services: number;
  /** What the pharmacy sale comes to, its own tax included. */
  products: number;
  /** Gift cards and credit sold. */
  prepaid: number;
  discount: number;
  /** All PPN on the ticket, whether added on top or found inside. */
  tax: number;
  /** The part of it on services and packages; the rest is on the pharmacy sale. */
  servicesTax: number;
  /** The clinic's own taxes, one entry each, and their sum. */
  extraTaxes: Array<ExtraTax & { amount: number }>;
  extraTax: number;
  total: number;
};

export function ticketTotals(lines: readonly TicketLineAmounts[], tax: TotalsTax): TicketTotals {
  const net = (l: TicketLineAmounts) => l.qty * l.unitPrice - l.discount;
  const own = lines.filter((l) => l.kind === "service" || l.kind === "package" || l.kind === "membership");
  const retail = lines.filter((l) => l.kind === "product");
  const prepaid = lines
    .filter((l) => l.kind === "gift_card" || l.kind === "credit")
    .reduce((sum, l) => sum + net(l), 0);

  const service = saleTotals(
    own.map((l) => ({ qty: 1, unitPrice: net(l), taxExempt: !l.taxable })),
    0,
    tax,
  );
  const product = saleTotals(
    retail.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, taxExempt: !l.taxable })),
    retail.reduce((sum, l) => sum + l.discount, 0),
    tax,
  );

  const extra = new Map<string, ExtraTax & { base: number }>();
  for (const line of own) {
    for (const t of line.extraTaxes ?? []) {
      const entry = extra.get(t.id) ?? { ...t, base: 0 };
      entry.base += net(line);
      extra.set(t.id, entry);
    }
  }
  const extraTaxes = [...extra.values()].map(({ base, ...t }) => ({ ...t, amount: applyRateBps(base, t.rateBps) }));
  const extraTax = extraTaxes.reduce((sum, t) => sum + t.amount, 0);

  return {
    services: service.subtotal,
    products: product.total,
    prepaid,
    discount: lines.reduce((sum, l) => sum + l.discount, 0),
    tax: service.taxAmount + product.taxAmount,
    servicesTax: service.taxAmount,
    extraTaxes,
    extraTax,
    total: service.total + product.total + prepaid + extraTax,
  };
}

/**
 * What each line came to on its own, tax and all, adding up to the total.
 *
 * A closed ticket stores its taxes once, for the whole; a refund needs to know
 * what one line's share was. Shared out from the stored figures rather than
 * worked out again, so the shares can never disagree with what was paid.
 */
export function lineShares<T extends TicketLineAmounts & { id: string }>(
  lines: readonly T[],
  ticket: { servicesTax: number; productsTax: number; taxMode: "inclusive" | "exclusive" | null; extraTaxes: ReadonlyArray<ExtraTax & { amount: number }> },
): Map<string, { gross: number; net: number; tax: number; extraTax: number }> {
  const net = (l: T) => l.qty * l.unitPrice - l.discount;
  const own = lines.filter((l) => l.kind === "service" || l.kind === "package" || l.kind === "membership");
  const retail = lines.filter((l) => l.kind === "product");
  const out = new Map(lines.map((l) => [l.id, { gross: net(l), net: net(l), tax: 0, extraTax: 0 }]));
  const share = (group: readonly T[], amount: number) => {
    const taxed = group.filter((l) => l.taxable);
    spread(amount, taxed.map(net)).forEach((tax, i) => {
      const entry = out.get(taxed[i].id)!;
      entry.tax = tax;
      if (ticket.taxMode === "inclusive") entry.net -= tax;
      else entry.gross += tax;
    });
  };
  share(own, ticket.servicesTax);
  share(retail, ticket.productsTax);
  for (const t of ticket.extraTaxes) {
    const carrying = own.filter((l) => l.extraTaxes?.some((x) => x.id === t.id));
    spread(t.amount, carrying.map(net)).forEach((amount, i) => {
      const entry = out.get(carrying[i].id)!;
      entry.extraTax += amount;
      entry.gross += amount;
    });
  }
  return out;
}

/** The deposit a service asks for at its price. */
export function depositFor(
  service: { depositMode: "none" | "percent" | "fixed"; depositValue: number },
  price: number,
): number {
  if (service.depositMode === "percent") return applyRateBps(price, service.depositValue);
  if (service.depositMode === "fixed") return Math.min(service.depositValue, price);
  return 0;
}
