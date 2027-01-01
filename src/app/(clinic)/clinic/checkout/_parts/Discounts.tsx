"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { promotionRefusal } from "@/lib/clinic/discounts";
import type { TicketDiscountInput } from "@/lib/clinic/promotions";
import type { ClientSummary } from "@/lib/dal/clinic/book";
import type { CheckoutOffers } from "@/lib/dal/clinic/checkout";
import { formatMoney, formatRateBps } from "@/lib/format/money";
import { Check, MoneyInput } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Dialog } from "../../../_ui/parts";
import { primary } from "../../../_ui/styles";
import { toDiscountLine, type Row } from "./rows";

export type Promotion = CheckoutOffers["promotions"][number];
export const promotionValue = (p: Pick<Promotion, "percent" | "value">) => (p.percent ? formatRateBps(p.value) : formatMoney(p.value));

type Chosen = { offers: CheckoutOffers; rows: readonly Row[]; value: TicketDiscountInput; onChange: (value: TicketDiscountInput) => void };
type Buyer = Pick<ClientSummary, "standing" | "category"> | null;
const box = "h-5 w-5 shrink-0 accent-[var(--accent)] pointer-fine:h-[1.125rem] pointer-fine:w-[1.125rem]";

/** The promotions running today, each with why it cannot be used if it cannot. */
export function Promotions({ offers, rows, client, value, mayManage, onChange }: Chosen & { client: Buyer; mayManage: boolean }) {
  const t = useTranslations();
  const lines = rows.map(toDiscountLine);
  const chosen = offers.promotions.filter((p) => value.promotionIds.includes(p.id));
  return (
    <section className="border-y border-line py-2 text-sm">
      <h3 className="inline">{t("clinic.nav.promotions")}:</h3>
      {offers.promotions.length === 0 && <span className="text-faint italic"> {t("clinic.checkout.noPromotions")}</span>}
      <ul>
        {offers.promotions.map((p) => {
          const on = value.promotionIds.includes(p.id);
          const refusal = on ? null : promotionRefusal(p, { at: offers.at, clientCategory: client?.category ?? null, actorId: offers.actorId, lines });
          const alone = !on && !refusal && chosen.length > 0 && (!p.combinable || chosen.some((c) => !c.combinable));
          return (
            <li key={p.id}>
              <label className={`flex min-h-11 items-center gap-2.5 py-1 pointer-fine:min-h-9 ${refusal || alone ? "text-faint" : "cursor-pointer"}`}>
                <input
                  type="checkbox" checked={on} disabled={refusal != null} className={box}
                  onChange={() => onChange({ ...value, promotionIds: on ? value.promotionIds.filter((id) => id !== p.id) : alone ? [p.id] : [...value.promotionIds, p.id] })}
                />
                <span className="min-w-0 flex-1">
                  <span className="block">{p.name}</span>
                  {(refusal || alone) && <span className="block text-xs">{t(alone ? "clinic.checkout.promotionReplaces" : `clinic.promotion.why.${refusal!.replace("promotion_", "")}`)}</span>}
                </span>
                <span className="tabular shrink-0">{promotionValue(p)}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {mayManage && <Link href="/clinic/promotions" target="_blank" className="flex min-h-11 items-center gap-1 text-accent hover:underline pointer-fine:min-h-8">{t("clinic.book.toPromotions")} <Icon name="external" size={15} /></Link>}
    </section>
  );
}

/** What a client's points buy them today. */
export function RewardDialog({ offers, rows, points, value, onChange, onClose }: Chosen & { points: number; onClose: () => void }) {
  const t = useTranslations();
  const lines = rows.map(toDiscountLine);
  const spent = offers.rewards.filter((r) => value.rewardIds.includes(r.id)).reduce((sum, r) => sum + r.points, 0);
  return (
    <Dialog title={t("clinic.checkout.redeem")} onClose={onClose} footer={<button type="button" className={primary} onClick={onClose}>{t("clinic.done")}</button>}>
      <p className="mb-1 text-sm text-muted">{t("clinic.checkout.rewards", { points: points - spent })}</p>
      {offers.rewards.length === 0 && <p className="text-sm text-muted italic">{t("clinic.checkout.noRewards")}</p>}
      <ul className="divide-y divide-rule">
        {offers.rewards.map((r) => {
          const on = value.rewardIds.includes(r.id);
          const has = r.kind === "discount" || lines.some((l) => l.unitPrice > 0 && (r.kind === "service" ? l.serviceId === r.serviceId : l.itemId === r.itemId));
          const short = points - spent < r.points;
          return (
            <li key={r.id}>
              <label className={`flex min-h-12 items-center gap-2.5 py-1.5 text-sm ${!on && (short || !has) ? "text-faint" : "cursor-pointer"}`}>
                <input
                  type="checkbox" checked={on} disabled={!on && (short || !has)} className={box}
                  onChange={() => onChange({ ...value, rewardIds: on ? value.rewardIds.filter((id) => id !== r.id) : [...value.rewardIds, r.id] })}
                />
                <span className="min-w-0 flex-1">
                  <span className="block">{r.name}</span>
                  {!on && !has && <span className="block text-xs">{t("clinic.checkout.rewardNeedsItem")}</span>}
                </span>
                <span className="tabular shrink-0">{t("clinic.loyalty.points", { n: r.points })}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

/** Off the whole ticket: what this client always gets, and what is given today. */
export function TicketDiscount({ client, value, mayPrice, onChange }: Pick<Chosen, "value" | "onChange"> & { client: Buyer; mayPrice: boolean }) {
  const t = useTranslations();
  const [byPercent, setByPercent] = useState(value.ticketAmount === 0);
  const set = (change: Partial<TicketDiscountInput>) => onChange({ ...value, ...change });
  const { membership, client: own } = client?.standing ?? { membership: null, client: null };
  return (
    <section className="flex flex-col gap-1 text-sm">
      {(membership || own) && (
        <Check checked={!value.skipStanding} onChange={(on) => set({ skipStanding: !on })}>
          {t("clinic.checkout.standing")}
          {membership && <span className="block text-xs text-muted">{t("clinic.checkout.standingMember", { name: membership.name ?? "", service: formatRateBps(membership.serviceBps), product: formatRateBps(membership.productBps) })}</span>}
          {own && <span className="block text-xs text-muted">{t("clinic.checkout.standingClient", { service: formatRateBps(own.serviceBps), product: formatRateBps(own.productBps) })}{own.name ? ` · ${own.name}` : ""}</span>}
        </Check>
      )}
      {mayPrice && (
        <div>
          <span className="mb-1 block text-xs text-muted">{t("clinic.checkout.ticketDiscount")}</span>
          <div className="flex">
            {byPercent
              ? <PercentInput bps={value.ticketBps} label={t("clinic.checkout.ticketDiscount")} onChange={(ticketBps) => set({ ticketBps, ticketAmount: 0 })} className="rounded-r-none" />
              : <MoneyInput value={value.ticketAmount || null} label={t("clinic.checkout.ticketDiscount")} onChange={(v) => set({ ticketAmount: v ?? 0, ticketBps: 0 })} className="w-full rounded-r-none" />}
            <select value={byPercent ? "percent" : "amount"} aria-label={t("clinic.checkout.discountBy")} onChange={(e) => { setByPercent(e.target.value === "percent"); set({ ticketBps: 0, ticketAmount: 0 }); }} className={`-ml-px w-17 shrink-0 rounded-l-none ${inputBase}`}>
              <option value="percent">%</option>
              <option value="amount">Rp</option>
            </select>
          </div>
        </div>
      )}
    </section>
  );
}

/** A percentage with up to two decimals, comma or point, kept as basis points. */
export function PercentInput({ bps, onChange, label, max = 10_000, className = "", disabled }: {
  bps: number; onChange: (bps: number) => void; label: string; max?: number; className?: string; disabled?: boolean;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const read = (text: string) => {
    if (text.trim() === "") return 0;
    const match = /^\s*(\d{1,3})(?:[.,](\d{1,2}))?\s*%?\s*$/u.exec(text);
    const value = match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : null;
    return value != null && value <= max ? value : null;
  };
  const bad = typed != null && read(typed) == null;
  const shown = bps === 0 ? "" : String(bps / 100).replace(".", ",");
  return (
    <input
      type="text" inputMode="decimal" value={typed ?? shown} disabled={disabled} placeholder="–" aria-label={`${label} (%)`} aria-invalid={bad || undefined}
      onFocus={(e) => e.currentTarget.select()} onBlur={() => { if (!bad) setTyped(null); }}
      onChange={(e) => { setTyped(e.target.value); const v = read(e.target.value); if (v != null) onChange(v); }}
      className={`tabular text-right ${inputClass} ${bad ? "border-critical" : ""} ${className}`}
    />
  );
}
