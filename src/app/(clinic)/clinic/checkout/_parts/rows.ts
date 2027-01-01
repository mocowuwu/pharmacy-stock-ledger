import type { ExtraLine, ServiceEdit } from "@/lib/clinic/checkout";
import { applyDiscounts, type DiscountLine, type DiscountResult } from "@/lib/clinic/discounts";
import type { ExtraTax, LineKind } from "@/lib/clinic/enums";
import type { TicketDiscountInput } from "@/lib/clinic/promotions";
import { ticketTotals, type TicketTotals } from "@/lib/clinic/totals";
import type { ClientSummary, TicketDetail } from "@/lib/dal/clinic/book";
import type { CheckoutOffers } from "@/lib/dal/clinic/checkout";

/** One line of the bill as it is being typed. */
export type Row = {
  key: string;
  /** Set for a service that has its time on the book. */
  lineId: string | null;
  kind: LineKind;
  name: string;
  /** The service, item, package or membership plan it is. */
  refId: string | null;
  employeeId: string | null;
  qty: number;
  price: number;
  listPrice: number;
  /** What staff typed off this line. The automatic discounts come after. */
  discount: number;
  taxable: boolean;
  extraTaxes: ExtraTax[];
  /** What makes it free, as `coverKey` writes it. */
  cover: string | null;
  /** Visits bought ahead, when that is what this line sells. */
  prepaid?: { serviceId: string; qty: number } | null;
  /** The membership being renewed, when that is what this line sells. */
  membershipId?: string | null;
  code?: string;
  expiresOn?: string | null;
  /** Another batch than the first to expire, and why. */
  batchId?: string | null;
  batchReason?: string;
};

export type SoldPackage = {
  id: string;
  services: Array<{ serviceId: string; qty: number }>;
  products: Array<{ itemId: string; qty: number }>;
};

export const net = (r: Row) => (r.cover ? 0 : r.qty * r.price - r.discount);

/* What covers a line, as one value a <select> can hold. */
export const coverKey = {
  session: (itemId: string) => `session:${itemId}`,
  membership: (id: string) => `membership:${id}`,
  package: (packageId: string) => `package:${packageId}`,
  prepaid: "prepaid:",
};
function coverage(cover: string | null) {
  const [kind, id] = (cover ?? ":").split(":");
  return {
    redeemsItemId: kind === "session" ? id : null,
    membershipId: kind === "membership" ? id : null,
    usesPackageId: kind === "package" ? id : null,
    usesPrepaid: kind === "prepaid",
  };
}

export function rowsOf(ticket: TicketDetail): Row[] {
  return ticket.lines.map((l) => ({
    key: l.id,
    lineId: l.kind === "service" && l.start != null ? l.id : null,
    kind: l.kind,
    name: l.name,
    refId: l.serviceId ?? l.itemId ?? l.packageId ?? l.membershipPlanId,
    employeeId: l.employeeId,
    qty: l.qty,
    price: l.unitPrice,
    listPrice: l.unitPrice,
    discount: l.manualDiscount,
    taxable: l.taxable,
    extraTaxes: l.extraTaxes,
    cover: l.redeemsItemId
      ? coverKey.session(l.redeemsItemId)
      : l.usesPackageId
        ? coverKey.package(l.usesPackageId)
        : l.usesPrepaid
          ? coverKey.prepaid
          : l.kind === "service" && l.membershipId
            ? coverKey.membership(l.membershipId)
            : null,
    prepaid: l.prepaidServiceId ? { serviceId: l.prepaidServiceId, qty: l.prepaidQty! } : null,
    membershipId: l.kind === "membership" ? l.membershipId : null,
    code: l.giftCardCode ?? undefined,
    expiresOn: l.giftCardExpiresOn,
    batchId: l.batchId,
    batchReason: l.batchReason ?? "",
  }));
}

export const toDiscountLine = (r: Row): DiscountLine => ({
  key: r.key,
  kind: r.kind,
  qty: r.qty,
  unitPrice: r.cover ? 0 : r.price,
  manualDiscount: r.cover ? 0 : r.discount,
  taxable: r.taxable,
  serviceId: r.kind === "service" ? r.refId : null,
  itemId: r.kind === "product" ? r.refId : null,
  packageId: r.kind === "package" && !r.prepaid ? r.refId : null,
});

/** The bill as it stands, by the same rules the server will charge it with. */
export function priceRows(
  rows: readonly Row[],
  offers: CheckoutOffers,
  standing: ClientSummary["standing"] | null,
  chosen: TicketDiscountInput,
): { result: DiscountResult; totals: TicketTotals } {
  const lines = rows.map(toDiscountLine);
  const picked = <T extends { id: string }>(all: readonly T[], ids: readonly string[]) =>
    ids.map((id) => all.find((x) => x.id === id)).filter((x): x is T => x != null);
  const result = applyDiscounts(lines, {
    client: standing?.client,
    membership: standing?.membership,
    skipStanding: chosen.skipStanding,
    promotions: picked(offers.promotions, chosen.promotionIds),
    ticketBps: chosen.ticketBps,
    ticketAmount: chosen.ticketAmount,
    rewards: picked(offers.rewards, chosen.rewardIds).sort((a, b) => a.points - b.points),
    tax: offers.tax,
  });
  const totals = ticketTotals(
    lines.map((l, i) => ({
      kind: l.kind, qty: l.qty, unitPrice: l.unitPrice, discount: result.byLine.get(l.key) ?? 0,
      taxable: l.taxable, extraTaxes: rows[i].extraTaxes,
    })),
    offers.tax,
  );
  return { result, totals };
}

/** The rows as the server wants them. */
export function toInput(rows: readonly Row[], removed: readonly Row[]): { services: ServiceEdit[]; extras: ExtraLine[] } {
  const extras = rows.filter((r) => r.lineId == null).map((r): ExtraLine => {
    const common = { qty: r.qty, unitPrice: r.cover ? null : r.price, discount: r.cover ? 0 : r.discount };
    if (r.kind === "gift_card") return { kind: "gift_card", code: r.code!, amount: r.price, expiresOn: r.expiresOn };
    if (r.kind === "credit") return { kind: "credit", amount: r.price };
    if (r.kind === "membership") return { kind: "membership", planId: r.refId!, employeeId: r.employeeId, membershipId: r.membershipId ?? null };
    if (r.kind === "product") return { kind: "product", itemId: r.refId!, employeeId: r.employeeId, batchId: r.batchId, batchReason: r.batchReason, ...common, ...coverage(r.cover) };
    if (r.prepaid) return { kind: "prepaid", ...r.prepaid, employeeId: r.employeeId, amount: r.price, discount: r.discount };
    if (r.kind === "package") return { kind: "package", packageId: r.refId!, employeeId: r.employeeId, ...common };
    return { kind: "service", serviceId: r.refId!, employeeId: r.employeeId!, ...common, ...coverage(r.cover) };
  });
  const services = [
    ...rows.filter((r) => r.lineId != null).map((r) => ({
      lineId: r.lineId!, qty: r.qty, unitPrice: r.cover ? null : r.price, discount: r.cover ? 0 : r.discount,
      employeeId: r.employeeId!, ...coverage(r.cover),
    })),
    ...removed.map((r) => ({ lineId: r.lineId!, qty: r.qty, employeeId: r.employeeId!, remove: true })),
  ];
  return { services, extras };
}
