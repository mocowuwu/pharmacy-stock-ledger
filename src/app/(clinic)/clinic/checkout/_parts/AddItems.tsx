"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ScanButton } from "@/components/BarcodeScanner";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import type { BookingChoices, ClientSummary } from "@/lib/dal/clinic/book";
import type { CheckoutOffers } from "@/lib/dal/clinic/checkout";
import { formatMoney } from "@/lib/format/money";
import { searchSellableAction } from "../../actions";
import { Check, MoneyInput } from "../../../_ui/fields";
import { Combo, type Choice } from "../../../_ui/Combo";
import { Icon } from "../../../_ui/icons";
import { neutral, outline, primary, scanButton } from "../../../_ui/styles";
import { termsFor } from "../../_book/shared";
import { InlineForm } from "./Frame";
import { coverKey, type Row, type SoldPackage } from "./rows";

export type NewRow = Pick<Row, "kind" | "name" | "refId" | "qty" | "price"> &
  Partial<Pick<Row, "employeeId" | "taxable" | "cover" | "prepaid" | "membershipId" | "code" | "expiresOn">>;

type Found = {
  products: Array<{ id: string; name: string; brand: string | null; price: number; stock: number; taxable: boolean; oversell: boolean }>;
  packages: Array<SoldPackage & { name: string; price: number; taxable: boolean; autoRedeem: boolean }>;
};
const NOTHING: Found = { products: [], packages: [] };

/** Finds services, packages and pharmacy items in one box; the links under it sell the rest. */
export function AddItems({ choices, offers, client, products, scanning, refund, children, onAdd, onPackage }: {
  choices: BookingChoices;
  offers: CheckoutOffers;
  client: ClientSummary | null;
  products: boolean;
  /** A barcode can be read with the camera; a scanner on a cable just types. */
  scanning: boolean;
  /** Where a past ticket is found to give something back on. */
  refund: string | null;
  /** Stands beside the search. */
  children?: ReactNode;
  onAdd: (rows: NewRow[]) => void;
  /** Remembers what is inside a package, for the visits on this ticket it may cover. */
  onPackage: (pack: SoldPackage) => void;
}) {
  const t = useTranslations();
  const found = useRef<Found>(NOTHING);
  const [selling, setSelling] = useState<"gift_card" | "credit" | "prepaid" | "membership" | null>(null);
  const [unknown, setUnknown] = useState<string | null>(null);
  const personFor = (serviceId: string) => choices.services.find((s) => s.id === serviceId)?.employeeIds?.[0] ?? choices.employees[0]?.id ?? null;
  const addPackage = (p: Found["packages"][number]) => {
    onPackage(p);
    const first = p.autoRedeem
      ? p.services.flatMap((inside): NewRow[] => {
          const service = choices.services.find((s) => s.id === inside.serviceId);
          return service ? [{ kind: "service", name: service.name, refId: service.id, employeeId: personFor(service.id), qty: 1, price: 0, taxable: service.taxable, cover: coverKey.package(p.id) }] : [];
        })
      : [];
    onAdd([{ kind: "package", name: p.name, refId: p.id, qty: 1, price: p.price, taxable: p.taxable }, ...first]);
  };
  const addProduct = (p: Found["products"][number]) => onAdd([{ kind: "product", name: p.name, refId: p.id, qty: 1, price: p.price, taxable: p.taxable }]);
  /** One box, held up to the camera: exactly one product, or it says so. */
  const scan = async (code: string) => {
    const result = await searchSellableAction(code, choices.clinicId);
    const only = result.ok && result.data.products.length === 1 ? result.data.products[0] : null;
    setUnknown(only ? null : code);
    if (only) addProduct(only);
  };
  const pick = (choice: Choice) => {
    const [kind, id] = [choice.id.slice(0, 1), choice.id.slice(2)];
    setUnknown(null);
    if (kind === "p") {
      const p = found.current.products.find((x) => x.id === id);
      if (p) addProduct(p);
    } else if (kind === "k") {
      const p = found.current.packages.find((x) => x.id === id);
      if (p) addPackage(p);
    } else {
      const s = choices.services.find((x) => x.id === id);
      if (s) onAdd([{ kind: "service", name: s.name, refId: s.id, employeeId: personFor(s.id), qty: 1, price: termsFor(s, personFor(s.id)).price, taxable: s.taxable }]);
    }
  };
  const sell = (rows: NewRow[]) => { onAdd(rows); setSelling(null); };
  const link = "inline-flex min-h-11 items-center gap-1 text-[0.8125rem] text-accent hover:underline pointer-fine:min-h-8";
  const open = (what: NonNullable<typeof selling>) => () => setSelling(selling === what ? null : what);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <div className="w-full sm:w-80">
          <Combo
            grey label={t("clinic.checkout.search")} placeholder={t(products ? "clinic.book.searchAll" : "clinic.checkout.searchServices")}
            options={choices.employees.length === 0 ? [] : choices.services.map((s) => ({ id: `s:${s.id}`, name: s.name, group: s.category, end: formatMoney(termsFor(s, personFor(s.id)).price) }))}
            find={async (text) => {
              const result = await searchSellableAction(text, choices.clinicId);
              found.current = result.ok ? result.data : NOTHING;
              return [
                ...found.current.packages.map((p) => ({ id: `k:${p.id}`, name: p.name, group: t("clinic.nav.packages"), end: formatMoney(p.price) })),
                ...found.current.products.map((p) => ({ id: `p:${p.id}`, name: p.name, note: [p.brand, t("clinic.checkout.stock", { n: p.stock })].filter(Boolean).join(" · "), group: t("clinic.nav.products"), end: formatMoney(p.price), disabled: p.stock <= 0 && !p.oversell })),
              ];
            }}
            onPick={pick}
          />
        </div>
        {products && scanning && <ScanButton onScan={(code) => void scan(code)} className={scanButton} />}
        {children}
      </div>
      {unknown && <p role="status" className="mt-1 text-sm text-critical">{t("clinic.checkout.scanUnknown", { code: unknown })}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        <button type="button" className={link} onClick={open("gift_card")}><Icon name="giftCards" size={15} /> {t("clinic.checkout.sellCard")}</button>
        {refund && <Link className={link} href={refund}><Icon name="swap" size={15} /> {t("clinic.refund.link")}</Link>}
        <button type="button" className={link} onClick={open("credit")}><Icon name="money" size={15} /> {t("clinic.checkout.sellCredit")}</button>
        <button type="button" className={link} onClick={open("prepaid")}><Icon name="repeat" size={15} /> {t("clinic.checkout.sellPrepaid")}</button>
        {offers.plans.length > 0 && <button type="button" className={link} onClick={open("membership")}><Icon name="memberships" size={15} /> {t(client?.membership ? "clinic.checkout.renewMembership" : "clinic.checkout.sellMembership")}</button>}
      </div>
      {selling === "gift_card" && <SellCard rules={offers.giftCards} today={offers.today} onClose={() => setSelling(null)} onAdd={(row) => sell([row])} />}
      {selling === "credit" && <SellCredit onClose={() => setSelling(null)} onAdd={(row) => sell([row])} />}
      {selling === "prepaid" && <SellPrepaid choices={choices} personFor={personFor} onClose={() => setSelling(null)} onAdd={sell} />}
      {selling === "membership" && <SellMembership offers={offers} client={client} onClose={() => setSelling(null)} onAdd={(row) => sell([row])} />}
    </>
  );
}

/** Letters and digits that cannot be mistaken for one another, read off a card. */
function newCode(): string {
  const alphabet = "ACDEFGHJKLMNPQRTUVWXY34679";
  return Array.from(crypto.getRandomValues(new Uint32Array(12)), (n) => alphabet[n % alphabet.length]).join("");
}

/** The same day `months` on, or the month's last day where there is none. */
function monthsOn(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Each press adds that much, the way notes are counted out. */
function QuickAmounts({ amounts, onPick }: { amounts: readonly number[]; onPick: (amount: number) => void }) {
  if (amounts.length === 0) return null;
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5">
      {amounts.map((a) => <button key={a} type="button" className="tabular min-h-10 rounded-full bg-fill px-2.5 text-xs hover:bg-line pointer-fine:min-h-6" onClick={() => onPick(a)}>+{formatMoney(a, { bare: true })}</button>)}
    </span>
  );
}

function SellCard({ rules, today, onClose, onAdd }: { rules: CheckoutOffers["giftCards"]; today: string; onClose: () => void; onAdd: (row: NewRow) => void }) {
  const t = useTranslations();
  const [amount, setAmount] = useState<number | null>(null);
  const [code, setCode] = useState("");
  const [expires, setExpires] = useState(rules.autoExpiryMonths > 0 ? monthsOn(today, rules.autoExpiryMonths) : "");
  const [never, setNever] = useState(!rules.requireExpiry && rules.autoExpiryMonths === 0);
  const ready = amount != null && amount > 0 && code.trim().length >= 4 && (never || expires !== "");
  return (
    <InlineForm
      title={t("clinic.checkout.sellCard")}
      actions={
        <>
          <button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className={primary} disabled={!ready} onClick={() => onAdd({ kind: "gift_card", name: code.trim().toUpperCase(), refId: null, qty: 1, price: amount!, code: code.trim().toUpperCase(), expiresOn: never ? null : expires })}>{t("clinic.checkout.addToOrder")}</button>
        </>
      }
    >
      <div className="grid items-start gap-x-5 gap-y-3 sm:grid-cols-3">
        <div>
          <Field label={t("clinic.giftCard.newCode")} required hint={rules.allowResell ? t("clinic.giftCard.resellHint") : undefined}><input value={code} onChange={(e) => setCode(e.target.value)} maxLength={40} placeholder={t("clinic.giftCard.scan")} autoComplete="off" className={inputClass} /></Field>
          <button type="button" className="min-h-10 text-xs text-accent hover:underline pointer-fine:min-h-7" onClick={() => setCode(newCode())}>{t("clinic.giftCard.makeCode")}</button>
        </div>
        <div>
          <Field label={t("clinic.checkout.amount")} required><MoneyInput value={amount} onChange={setAmount} label={t("clinic.checkout.amount")} /></Field>
          <QuickAmounts amounts={rules.quickAmounts} onPick={(more) => setAmount((amount ?? 0) + more)} />
        </div>
        <div>
          <Field label={t("clinic.giftCard.expiration")} required={rules.requireExpiry}><input type="date" min={today} value={never ? "" : expires} disabled={never} onChange={(e) => setExpires(e.target.value)} className={inputClass} /></Field>
          {!rules.requireExpiry && <Check checked={never} onChange={setNever}>{t("clinic.giftCard.noExpiry")}</Check>}
        </div>
      </div>
    </InlineForm>
  );
}

function SellCredit({ onClose, onAdd }: { onClose: () => void; onAdd: (row: NewRow) => void }) {
  const t = useTranslations();
  const [amount, setAmount] = useState<number | null>(null);
  return (
    <InlineForm
      title={t("clinic.checkout.sellCredit")}
      actions={<><button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button><button type="button" className={primary} disabled={!amount} onClick={() => onAdd({ kind: "credit", name: "credit", refId: null, qty: 1, price: amount! })}>{t("clinic.checkout.addToOrder")}</button></>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">{t("clinic.checkout.creditHint")}</p>
        <Field label={t("clinic.checkout.amount")}><MoneyInput value={amount} onChange={setAmount} label={t("clinic.checkout.amount")} /></Field>
      </div>
    </InlineForm>
  );
}

/** Several visits of one service paid now, some of them perhaps used today. */
function SellPrepaid({ choices, personFor, onClose, onAdd }: {
  choices: BookingChoices; personFor: (serviceId: string) => string | null; onClose: () => void; onAdd: (rows: NewRow[]) => void;
}) {
  const t = useTranslations();
  const [serviceId, setServiceId] = useState(choices.services[0]?.id ?? "");
  const [qty, setQty] = useState(5);
  const [amount, setAmount] = useState<number | null>(null);
  const [used, setUsed] = useState(1);
  const service = choices.services.find((s) => s.id === serviceId);
  const listed = (service?.price ?? 0) * qty;
  const offer = service?.prepaidOffers.find((o) => o.qty === qty)?.price ?? listed;
  const whole = (value: string, min: number, max: number) => Math.max(min, Math.min(max, Math.trunc(Number(value) || min)));
  return (
    <InlineForm
      title={t("clinic.checkout.sellPrepaid")}
      actions={
        <>
        <button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button>
        <button
          type="button" className={primary} disabled={!service}
          onClick={() => {
            const sold: NewRow = { kind: "package", name: `${service!.name} × ${qty}`, refId: null, qty: 1, price: amount ?? offer, taxable: service!.taxable, prepaid: { serviceId, qty } };
            const today: NewRow = { kind: "service", name: service!.name, refId: serviceId, employeeId: personFor(serviceId), qty: used, price: 0, taxable: service!.taxable, cover: coverKey.prepaid };
            onAdd(used > 0 ? [sold, today] : [sold]);
          }}
        >
          {t("clinic.checkout.addToOrder")}
        </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t("clinic.checkout.prepaidService")}>
          <select value={serviceId} onChange={(e) => { setServiceId(e.target.value); setAmount(null); }} className={inputClass}>
            {choices.services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        {service && service.prepaidOffers.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {service.prepaidOffers.map((o) => <button key={o.qty} type="button" aria-pressed={qty === o.qty} className={`${outline} ${qty === o.qty ? "bg-accent-soft" : ""}`} onClick={() => { setQty(o.qty); setAmount(null); }}>{o.qty} × · {formatMoney(o.price)}</button>)}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("clinic.checkout.prepaidQty")}><input type="number" inputMode="numeric" min={1} max={999} value={qty} onChange={(e) => { setQty(whole(e.target.value, 1, 999)); setAmount(null); }} className={`tabular w-full ${inputBase}`} /></Field>
          <Field label={t("clinic.checkout.prepaidUsed")}><input type="number" inputMode="numeric" min={0} max={qty} value={Math.min(used, qty)} onChange={(e) => setUsed(whole(e.target.value, 0, qty))} className={`tabular w-full ${inputBase}`} /></Field>
        </div>
        <Field label={t("clinic.checkout.prepaidPrice")} hint={t("clinic.package.worth", { amount: formatMoney(listed) })}><MoneyInput value={amount ?? offer} onChange={setAmount} label={t("clinic.checkout.prepaidPrice")} /></Field>
      </div>
    </InlineForm>
  );
}

/** A plan for somebody without one, or the next period of the one they have. */
function SellMembership({ offers, client, onClose, onAdd }: { offers: CheckoutOffers; client: ClientSummary | null; onClose: () => void; onAdd: (row: NewRow) => void }) {
  const t = useTranslations();
  const running = client?.membership ?? null;
  const [planId, setPlanId] = useState(running?.planId ?? offers.plans[0]?.id ?? "");
  const [renew, setRenew] = useState(running != null);
  const plan = offers.plans.find((p) => p.id === planId);
  return (
    <InlineForm
      title={t(running ? "clinic.checkout.renewMembership" : "clinic.checkout.sellMembership")}
      actions={
        <>
        <button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button>
        <button
          type="button" className={primary} disabled={!client || (running ? !renew : !plan)}
          onClick={() => onAdd(running
            ? { kind: "membership", name: running.name, refId: running.planId, qty: 1, price: running.price, taxable: plan?.taxable ?? false, membershipId: running.id }
            : { kind: "membership", name: plan!.name, refId: plan!.id, qty: 1, price: plan!.price, taxable: plan!.taxable, membershipId: null })}
        >
          {t("clinic.checkout.addToOrder")}
        </button>
        </>
      }
    >
      {!client ? <p className="text-sm">{t("clinic.errors.client_required")}</p> : running ? (
        <Check checked={renew} onChange={setRenew}>{t("clinic.checkout.renewIt", { name: running.name, amount: formatMoney(running.price) })}</Check>
      ) : (
        <ul className="divide-y divide-rule">
          {offers.plans.map((p) => (
            <li key={p.id}>
              <label className="flex min-h-12 cursor-pointer items-center gap-2.5 py-2 text-sm">
                <input type="radio" name="plan" checked={planId === p.id} onChange={() => setPlanId(p.id)} className="h-5 w-5 accent-[var(--accent)]" />
                <span className="min-w-0 flex-1 font-medium">{p.name}</span>
                <span className="tabular text-right">{formatMoney(p.price)}<span className="block text-xs text-muted">{t("clinic.membership.every", { n: p.everyMonths })}</span></span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </InlineForm>
  );
}
