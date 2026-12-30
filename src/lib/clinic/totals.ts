import { saleTotals, type TotalsTax } from "@/lib/stock/totals";
import { applyRateBps } from "@/lib/format/money";
import type { LineKind } from "./enums";

/**
 * What a ticket comes to.
 *
 * One function for the checkout screen and the server, like the till's. The
 * products on a ticket are a pharmacy sale, so their part is computed exactly
 * as `commitSale` will: same function, same discount spread. Services and
 * packages are taxed on what each line comes to after its own discount. Gift
 * cards and account credit are money changing pockets, not a sale: they add to
 * what is paid and never carry tax or count as revenue.
 */
export type TicketLineAmounts = {
  kind: LineKind;
  qty: number;
  unitPrice: number;
  discount: number;
  taxable: boolean;
};

export type TicketTotals = {
  /** Services and packages, after discount, before any tax added on top. */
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
  total: number;
};

export function ticketTotals(lines: readonly TicketLineAmounts[], tax: TotalsTax): TicketTotals {
  const net = (l: TicketLineAmounts) => l.qty * l.unitPrice - l.discount;
  const own = lines.filter((l) => l.kind === "service" || l.kind === "package");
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

  return {
    services: service.subtotal,
    products: product.total,
    prepaid,
    discount: lines.reduce((sum, l) => sum + l.discount, 0),
    tax: service.taxAmount + product.taxAmount,
    servicesTax: service.taxAmount,
    total: service.total + product.total + prepaid,
  };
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
