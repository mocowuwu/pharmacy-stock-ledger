"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { inputBase, inputClass } from "@/components/ui";
import type { ExtraLine, PaymentInput } from "@/lib/clinic/checkout";
import { TENDERS, type LineKind, type Tender } from "@/lib/clinic/enums";
import { formatMoney, parseMoney } from "@/lib/format/money";
import type { BookingChoices, TicketDetail } from "@/lib/dal/clinic/book";
import { closeAction, depositAction, giftCardLookupAction, loadClient, saveLinesAction, searchSellableAction } from "../../actions";
import type { Failure } from "../../result";
import { ClientPicker, type PickedClient } from "../../../_ui/ClientPicker";
import { MoneyInput } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { lineName } from "../../../_ui/line-name";
import { Avatar, Dialog, iconButton, outline, Panel, pill, plain, Refusal } from "../../../_ui/parts";

type Row = {
  key: string;
  /** Set for a service that has its time on the book. */
  lineId: string | null;
  kind: LineKind;
  name: string;
  refId: string | null;
  employeeId: string | null;
  qty: number;
  price: number;
  listPrice: number;
  discount: number;
  code?: string;
  expiresOn?: string | null;
  redeems: string | null;
};
type Totals = { services: number; products: number; prepaid: number; discount: number; tax: number; total: number; paid: number; due: number };
type Session = NonNullable<TicketDetail["client"]>["sessions"][number];

const net = (r: Row) => (r.redeems ? 0 : r.qty * r.price - r.discount);

export function Checkout({ ticket, choices, rights, taxOnTop }: {
  ticket: TicketDetail;
  choices: BookingChoices;
  rights: { price: boolean; addClient: boolean; products: boolean };
  taxOnTop: boolean;
}) {
  const t = useTranslations();
  const [step, setStep] = useState<1 | 2>(1);
  const [client, setClient] = useState<PickedClient | null>(ticket.client && { id: ticket.client.id, name: ticket.client.name, phone: ticket.client.phone });
  const [changing, setChanging] = useState(false);
  const [sessions, setSessions] = useState<Session[]>(ticket.client?.sessions ?? []);
  const [balance, setBalance] = useState(ticket.client?.balance ?? 0);
  const [rows, setRows] = useState<Row[]>(() =>
    ticket.lines.map((l) => ({
      key: l.id, lineId: l.kind === "service" && l.start != null ? l.id : null, kind: l.kind, name: l.name,
      refId: l.serviceId ?? l.itemId ?? l.packageId, employeeId: l.employeeId, qty: l.qty, price: l.unitPrice,
      listPrice: l.unitPrice, discount: l.discount, code: l.giftCardCode ?? undefined, expiresOn: l.giftCardExpiresOn, redeems: l.redeemsItemId,
    })),
  );
  const [removed, setRemoved] = useState<Row[]>([]);
  const [totals, setTotals] = useState<Totals>(ticket.totals);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();

  const set = (key: string, change: Partial<Row>) => {
    setFailure(null);
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));
  };
  const add = (row: Omit<Row, "key" | "lineId" | "discount" | "redeems" | "listPrice">) =>
    setRows((all) => {
      const same = all.find((r) => r.lineId == null && r.kind === row.kind && r.refId === row.refId && row.kind !== "gift_card" && row.kind !== "credit" && !r.redeems);
      if (same) return all.map((r) => (r === same ? { ...r, qty: r.qty + row.qty } : r));
      return [...all, { ...row, key: `${row.kind}-${all.length}-${Math.random()}`, lineId: null, discount: 0, redeems: null, listPrice: row.price }];
    });
  const pickClient = (next: PickedClient | null) => {
    setClient(next);
    setChanging(next == null);
    // A session belongs to the client it was sold to.
    setRows((all) => all.map((r) => (r.redeems ? { ...r, redeems: null, price: r.listPrice || serviceOf(r)?.price || 0 } : r)));
    setSessions([]);
    setBalance(0);
    if (next) void loadClient(next.id).then((r) => { if (r.ok) { setSessions(r.data.sessions); setBalance(r.data.balance); } });
  };
  const serviceOf = (r: Row) => choices.services.find((s) => s.id === r.refId);

  const save = (then: () => void) =>
    start(async () => {
      const extras: ExtraLine[] = rows.filter((r) => r.lineId == null).map((r) => {
        const common = { qty: r.qty, unitPrice: r.redeems ? null : r.price, discount: r.redeems ? 0 : r.discount };
        if (r.kind === "gift_card") return { kind: "gift_card", code: r.code!, amount: r.price, expiresOn: r.expiresOn };
        if (r.kind === "credit") return { kind: "credit", amount: r.price };
        if (r.kind === "product") return { kind: "product", itemId: r.refId!, ...common };
        if (r.kind === "package") return { kind: "package", packageId: r.refId!, ...common };
        return { kind: "service", serviceId: r.refId!, employeeId: r.employeeId!, redeemsItemId: r.redeems, ...common };
      });
      const result = await saveLinesAction({
        ticketId: ticket.id, clientId: client?.id ?? null, extras,
        services: [
          ...rows.filter((r) => r.lineId != null).map((r) => ({
            lineId: r.lineId!, qty: r.qty, unitPrice: r.redeems ? null : r.price, discount: r.discount, employeeId: r.employeeId!, redeemsItemId: r.redeems,
          })),
          ...removed.map((r) => ({ lineId: r.lineId!, qty: r.qty, employeeId: r.employeeId!, remove: true })),
        ],
      });
      if (!result.ok) return setFailure(result);
      setFailure(null);
      setRemoved([]);
      setTotals(result.data);
      then();
    });

  const subtotal = rows.reduce((sum, r) => sum + net(r), 0);
  return (
    <>
      <div className="border-b border-rule bg-surface">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 sm:px-5">
          <Link href="/clinic/checkout" className={iconButton} aria-label={t("common.back")}><Icon name="left" /></Link>
          <h1 className="min-w-0 truncate text-lg font-semibold">
            {t("clinic.nav.checkout")} <span className="font-normal text-muted">/ {client?.name ?? t("clinic.book.walkIn")}</span>
          </h1>
          <ol className="flex w-full items-center gap-2 text-xs font-semibold tracking-wide text-muted uppercase sm:ml-auto sm:w-auto">
            <li aria-current={step === 1 ? "step" : undefined} className={step === 1 ? "text-accent" : ""}>{t("clinic.checkout.step1")}</li>
            <li aria-hidden="true"><Icon name="right" size={14} /></li>
            <li aria-current={step === 2 ? "step" : undefined} className={step === 2 ? "text-accent" : ""}>{t("clinic.checkout.step2")}</li>
          </ol>
        </div>
      </div>
      {step === 1 ? (
        <div className="mx-auto grid w-full max-w-6xl items-start gap-4 p-3 sm:p-5 lg:grid-cols-[1fr_20rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <Panel className="p-4">
              {client && !changing ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Avatar name={client.name} size="lg" />
                  <div className="min-w-48 flex-1">
                    <p className="text-lg font-semibold break-words">{client.name}</p>
                    <p className="tabular text-sm text-muted">{client.phone ?? t("clinic.client.noContact")}</p>
                    {balance !== 0 && (
                      <p className={`text-sm font-medium ${balance < 0 ? "text-critical" : "text-muted"}`}>
                        {t(balance < 0 ? "clinic.client.owes" : "clinic.client.credit", { amount: formatMoney(Math.abs(balance)) })}
                      </p>
                    )}
                  </div>
                  <div className="-ml-3 flex flex-wrap sm:ml-0">
                    {rights.addClient && <Link className={plain} href={`/clinic/clients/${client.id}`}>{t("clinic.client.viewProfile")}</Link>}
                    <button type="button" className={plain} onClick={() => setChanging(true)}>{t("clinic.checkout.changeClient")}</button>
                  </div>
                </div>
              ) : (
                <ClientPicker value={null} onChange={pickClient} canAdd={rights.addClient} />
              )}
              {ticket.client?.notes.filter((n) => n.popup).map((n) => (
                <p key={n.id} className="mt-3 flex gap-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm whitespace-pre-wrap text-warning-ink"><Icon name="note" size={18} /> {n.body}</p>
              ))}
            </Panel>
            <Panel title={t("clinic.checkout.items")}>
              <AddItems choices={choices} products={rights.products} onAdd={add} />
              {rows.length === 0 && <p className="px-4 pb-6 text-center text-sm text-muted">{t("clinic.checkout.empty")}</p>}
              <ul className="divide-y divide-rule border-t border-rule">
                {rows.map((r) => (
                  <RowEditor
                    key={r.key} row={r} choices={choices} mayPrice={rights.price}
                    sessions={sessions.filter((s) => r.kind === "service" && s.serviceId === r.refId)}
                    onChange={(change) => set(r.key, change)}
                    onRedeem={(itemId) => set(r.key, itemId ? { redeems: itemId, price: 0, discount: 0 } : { redeems: null, price: serviceOf(r)?.price ?? r.listPrice })}
                    onRemove={() => { setRows(rows.filter((x) => x !== r)); if (r.lineId) setRemoved([...removed, r]); }}
                  />
                ))}
              </ul>
            </Panel>
          </div>
          <Panel title={t("clinic.checkout.summary")} className="lg:sticky lg:top-24">
            <dl className="flex flex-col gap-2 p-4 text-sm">
              {rows.map((r) => (
                <div key={r.key} className="flex justify-between gap-3">
                  <dt className="min-w-0 text-muted">{lineName(t, r)}{r.qty > 1 ? ` × ${r.qty}` : ""}</dt>
                  <dd className="tabular shrink-0">{r.redeems ? t("clinic.ticket.prepaid") : formatMoney(net(r))}</dd>
                </div>
              ))}
              {ticket.totals.paid > 0 && <Sum label={t("clinic.checkout.deposit")} value={-ticket.totals.paid} />}
              <div className="flex justify-between border-t border-rule pt-2 text-base font-semibold"><dt>{t("common.total")}</dt><dd className="tabular">{formatMoney(subtotal - ticket.totals.paid)}</dd></div>
              {taxOnTop && <p className="text-xs text-muted">{t("clinic.checkout.taxLater")}</p>}
            </dl>
            <div className="flex flex-col gap-2 p-4 pt-0">
              <Refusal failure={failure} />
              <button type="button" className={pill} disabled={busy || rows.length === 0} onClick={() => save(() => setStep(2))}>{t("clinic.checkout.proceed")}</button>
            </div>
          </Panel>
        </div>
      ) : (
        <Payment ticketId={ticket.id} rows={rows} totals={totals} setTotals={setTotals} choices={choices} balance={client ? balance : null} hasClient={client != null} onBack={() => setStep(1)} />
      )}
    </>
  );
}

function Sum({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? "text-base font-semibold" : ""}`}>
      <dt className={strong ? "" : "text-muted"}>{label}</dt>
      <dd className="tabular">{value < 0 ? `−${formatMoney(-value)}` : formatMoney(value)}</dd>
    </div>
  );
}

function RowEditor({ row, choices, sessions, mayPrice, onChange, onRedeem, onRemove }: {
  row: Row; choices: BookingChoices; sessions: Session[]; mayPrice: boolean;
  onChange: (change: Partial<Row>) => void; onRedeem: (itemId: string | null) => void; onRemove: () => void;
}) {
  const t = useTranslations();
  const fixed = row.kind === "gift_card" || row.kind === "credit";
  return (
    <li className="px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{lineName(t, row)}</p>
          {row.kind !== "service" && !fixed && <p className="text-xs text-muted">{t(`clinic.line.${row.kind}`)}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="tabular font-semibold">{row.redeems ? t("clinic.ticket.prepaid") : formatMoney(net(row))}</span>
          <button type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name: lineName(t, row) })} onClick={onRemove}><Icon name="trash" size={18} /></button>
        </div>
      </div>
      {!fixed && (
        <div className="mt-1.5 grid grid-cols-[5.5rem_1fr_1fr] gap-2.5 sm:grid-cols-[5.5rem_9rem_9rem_1fr]">
          <Cell label={t("common.quantity")}>
            <input
              type="number" min={1} max={999} inputMode="numeric" value={row.qty} aria-label={t("common.quantity")} className={`tabular w-full ${inputBase}`}
              onChange={(e) => onChange({ qty: Math.max(1, Math.min(999, Math.trunc(Number(e.target.value) || 1))) })}
            />
          </Cell>
          <Cell label={t("clinic.checkout.unitPrice")}><MoneyInput value={row.price} disabled={!mayPrice || row.redeems != null} label={t("clinic.checkout.unitPrice")} onChange={(price) => onChange({ price: price ?? 0 })} /></Cell>
          <Cell label={t("clinic.checkout.discount")}><DiscountInput gross={row.qty * row.price} value={row.discount} disabled={!mayPrice || row.redeems != null} onChange={(discount) => onChange({ discount })} /></Cell>
          {row.kind === "service" && (
            <div className="col-span-3 sm:col-span-1">
              <Cell label={t("clinic.book.with")}>
                <select value={row.employeeId ?? ""} onChange={(e) => onChange({ employeeId: e.target.value })} className={inputClass}>
                  {choices.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </Cell>
            </div>
          )}
        </div>
      )}
      {sessions.length > 0 && (
        <select value={row.redeems ?? ""} onChange={(e) => onRedeem(e.target.value || null)} aria-label={t("clinic.checkout.usePrepaid")} className={`mt-2 ${inputClass}`}>
          <option value="">{t("clinic.checkout.payNormally")}</option>
          {sessions.map((s) => <option key={s.itemId} value={s.itemId}>{t("clinic.checkout.useSession", { name: s.packageName, left: s.left })}</option>)}
        </select>
      )}
    </li>
  );
}

const Cell = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted">{label}{children}</label>
);

/** Rupiah, or a percentage typed as "10%", which becomes rupiah at once. */
function DiscountInput({ gross, value, disabled, onChange }: { gross: number; value: number; disabled: boolean; onChange: (v: number) => void }) {
  const t = useTranslations();
  const [typed, setTyped] = useState<string | null>(null);
  const read = (text: string) => {
    const percent = /^\s*(\d{1,3})\s*%\s*$/u.exec(text);
    const amount = percent ? Math.round((gross * Math.min(100, Number(percent[1]))) / 100) : text.trim() === "" ? 0 : parseMoney(text);
    return amount == null ? null : Math.min(amount, gross);
  };
  const bad = typed != null && read(typed) == null;
  return (
    <input
      type="text" value={typed ?? (value ? formatMoney(value, { bare: true }) : "")} disabled={disabled} placeholder={t("clinic.checkout.discountHint")}
      aria-label={t("clinic.checkout.discount")} aria-invalid={bad || undefined} onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => { setTyped(e.target.value); const v = read(e.target.value); if (v != null) onChange(v); }} onBlur={() => setTyped(null)}
      className={`tabular min-w-0 text-right ${inputClass} ${bad ? "border-critical" : ""}`}
    />
  );
}

/** Finds services, packages and pharmacy items in one box. */
function AddItems({ choices, products, onAdd }: {
  choices: BookingChoices; products: boolean;
  onAdd: (row: { kind: LineKind; name: string; refId: string | null; employeeId: string | null; qty: number; price: number; code?: string; expiresOn?: string | null }) => void;
}) {
  const t = useTranslations();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ products: Array<{ id: string; name: string; brand: string | null; price: number; stock: number }>; packages: Array<{ id: string; name: string; price: number }> }>({ products: [], packages: [] });
  const [selling, setSelling] = useState<"gift_card" | "credit" | null>(null);
  const latest = useRef(0);
  const text = query.trim().toLowerCase();
  useEffect(() => {
    const run = ++latest.current;
    const timer = setTimeout(async () => {
      const result = text.length >= 2 ? await searchSellableAction(text) : null;
      if (run === latest.current) setFound(result?.ok ? result.data : { products: [], packages: [] });
    }, 200);
    return () => clearTimeout(timer);
  }, [text]);
  const services = text.length >= 2 ? choices.services.filter((s) => `${s.name} ${s.code}`.toLowerCase().includes(text)).slice(0, 8) : [];
  const hit = (key: string, name: string, note: string, price: number, pick: () => void, disabled = false) => (
    <li key={key}>
      <button type="button" disabled={disabled} onClick={() => { pick(); setQuery(""); }} className="flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-1.5 text-left text-sm hover:bg-accent-soft disabled:opacity-50">
        <span className="min-w-0"><span className="block truncate font-medium">{name}</span><span className="block text-xs text-muted">{note}</span></span>
        <span className="tabular shrink-0">{formatMoney(price)}</span>
      </button>
    </li>
  );
  const none = text.length >= 2 && services.length + found.products.length + found.packages.length === 0;
  return (
    <div className="p-4">
      <div className="relative">
        <Icon name="search" size={18} className="pointer-events-none absolute top-3.5 left-3 text-faint" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t(products ? "clinic.checkout.search" : "clinic.checkout.searchServices")} aria-label={t("clinic.checkout.search")} className={`${inputClass} pl-10`} />
      </div>
      {text.length >= 2 && (
        <ul className="mt-1 max-h-80 divide-y divide-rule overflow-y-auto rounded-md border border-rule">
          {services.map((s) => hit(s.id, s.name, s.category, s.price, () => onAdd({ kind: "service", name: s.name, refId: s.id, employeeId: s.employeeIds?.[0] ?? choices.employees[0]?.id ?? null, qty: 1, price: s.price }), choices.employees.length === 0))}
          {found.packages.map((p) => hit(p.id, p.name, t("clinic.line.package"), p.price, () => onAdd({ kind: "package", name: p.name, refId: p.id, employeeId: null, qty: 1, price: p.price })))}
          {found.products.map((p) => hit(p.id, p.name, [p.brand, t("clinic.checkout.stock", { n: p.stock })].filter(Boolean).join(" · "), p.price, () => onAdd({ kind: "product", name: p.name, refId: p.id, employeeId: null, qty: 1, price: p.price }), p.stock <= 0))}
          {none && <li className="px-3.5 py-3 text-sm text-muted">{t("clinic.checkout.noMatch")}</li>}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={plain} onClick={() => setSelling("gift_card")}><Icon name="giftCards" size={18} /> {t("clinic.checkout.sellCard")}</button>
        <button type="button" className={plain} onClick={() => setSelling("credit")}><Icon name="plus" size={18} /> {t("clinic.checkout.sellCredit")}</button>
      </div>
      {selling && (
        <SellMoney
          kind={selling} onClose={() => setSelling(null)}
          onAdd={(amount, code, expiresOn) => { onAdd({ kind: selling, name: code, refId: null, employeeId: null, qty: 1, price: amount, code, expiresOn }); setSelling(null); }}
        />
      )}
    </div>
  );
}

/** Letters and digits that cannot be mistaken for one another, read off a card. */
function newCode(): string {
  const alphabet = "ACDEFGHJKLMNPQRTUVWXY34679";
  return Array.from(crypto.getRandomValues(new Uint32Array(12)), (n) => alphabet[n % alphabet.length]).join("");
}

function SellMoney({ kind, onClose, onAdd }: { kind: "gift_card" | "credit"; onClose: () => void; onAdd: (amount: number, code: string, expiresOn: string | null) => void }) {
  const t = useTranslations();
  const [amount, setAmount] = useState<number | null>(null);
  const [code, setCode] = useState(() => (kind === "gift_card" ? newCode() : ""));
  const [expires, setExpires] = useState("");
  return (
    <Dialog
      title={t(kind === "gift_card" ? "clinic.checkout.sellCard" : "clinic.checkout.sellCredit")} onClose={onClose}
      footer={<button type="button" className={pill} disabled={!amount || (kind === "gift_card" && code.trim().length < 4)} onClick={() => onAdd(amount!, code.trim().toUpperCase(), expires || null)}>{t("clinic.checkout.add")}</button>}
    >
      <div className="flex flex-col gap-4">
        {kind === "credit" && <p className="text-sm text-muted">{t("clinic.checkout.creditHint")}</p>}
        <Cell label={t("clinic.checkout.amount")}><MoneyInput value={amount} onChange={setAmount} label={t("clinic.checkout.amount")} /></Cell>
        {kind === "gift_card" && (
          <>
            <Cell label={t("clinic.giftCard.code")}><input value={code} onChange={(e) => setCode(e.target.value)} maxLength={40} className={`font-mono ${inputClass}`} /></Cell>
            <Cell label={t("clinic.giftCard.expires")}><input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} className={inputClass} /></Cell>
          </>
        )}
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ step 2 */

type Tip = { employeeId: string; amount: number; kind: "direct" | "withheld" };

function Payment({ ticketId, rows, totals, setTotals, choices, balance, hasClient, onBack }: {
  ticketId: string; rows: Row[]; totals: Totals; setTotals: (t: Totals) => void; choices: BookingChoices;
  balance: number | null; hasClient: boolean; onBack: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [payments, setPayments] = useState<PaymentInput[]>([]);
  const [tips, setTips] = useState<Tip[]>([]);
  const [change, setChange] = useState(0);
  const [amount, setAmount] = useState<number | null>(null);
  const [tender, setTender] = useState<Tender>("tunai");
  const [comment, setComment] = useState("");
  const [code, setCode] = useState("");
  const [card, setCard] = useState<{ code: string; balance: number } | null>(null);
  const [toTip, setToTip] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();

  const people = [...new Set([...rows.map((r) => r.employeeId).filter((id): id is string => id != null), ...choices.employees.map((e) => e.id)])];
  const [tipFor, setTipFor] = useState(people[0] ?? "");
  const [tipAmount, setTipAmount] = useState<number | null>(null);
  const [tipKind, setTipKind] = useState<Tip["kind"]>("withheld");

  const held = tips.filter((x) => x.kind === "withheld").reduce((s, x) => s + x.amount, 0);
  const due = totals.total + held - totals.paid;
  const offered = payments.reduce((s, p) => s + p.amount, 0);
  const owed = Math.max(0, due - offered);
  const entered = amount ?? owed;
  const over = Math.max(0, entered - owed);
  // Only cash gives change; anything else over the bill is a mistyped amount.
  const mayAdd = entered > 0 && owed > 0 && (over === 0 || tender === "tunai" || toTip) && (tender !== "gift_card" || code.trim() !== "");

  const addPayment = () => {
    setFailure(null);
    const tipIt = toTip && over > 0 && tipFor !== "";
    if (tipIt) setTips([...tips, { employeeId: tipFor, amount: over, kind: "withheld" }]);
    else if (over > 0) setChange(change + over);
    setPayments([...payments, { tender, amount: tipIt ? entered : entered - over, giftCardCode: tender === "gift_card" ? code.trim() : null, comment: comment.trim() || null }]);
    setAmount(null); setComment(""); setCode(""); setCard(null); setToTip(false);
  };
  const close = (allowShortConsumables: boolean) =>
    start(async () => {
      const result = await closeAction({ ticketId, payments, tips, allowShortConsumables });
      if (result.ok) router.push(`/clinic/tickets/${ticketId}?closed=1${change > 0 ? `&change=${change}` : ""}`);
      else setFailure(result);
    });
  const keepAsDeposit = () =>
    start(async () => {
      // One at a time, and each that lands leaves the list: a refusal halfway
      // must not take the first one twice.
      let left = payments;
      for (const payment of payments) {
        const result = await depositAction({ ticketId, payment });
        if (!result.ok) return setFailure(result);
        left = left.slice(1);
        setPayments(left);
        setTotals({ ...totals, paid: totals.paid + payment.amount });
      }
      router.push("/clinic/checkout");
    });

  const tenders = TENDERS.filter((x) => (x === "client_credit" ? (balance ?? 0) > 0 : x === "pay_later" ? hasClient : true));
  return (
    <div className="mx-auto grid w-full max-w-6xl items-start gap-4 p-3 sm:p-5 lg:grid-cols-[1fr_20rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <Panel title={t("clinic.checkout.enterPayment")} actions={<span className="text-sm">{t("clinic.checkout.owed")} <span className="tabular font-semibold">{formatMoney(owed)}</span></span>}>
          <div className="flex flex-col gap-3 p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Cell label={t("clinic.checkout.paidAmount")}><MoneyInput value={amount ?? owed} label={t("clinic.checkout.paidAmount")} onChange={setAmount} /></Cell>
              <Cell label={t("clinic.checkout.tender")}>
                <select value={tender} onChange={(e) => { setTender(e.target.value as Tender); setFailure(null); }} className={inputClass}>
                  {tenders.map((x) => <option key={x} value={x}>{t(`clinic.tender.${x}`)}{x === "client_credit" ? ` (${formatMoney(balance ?? 0)})` : ""}</option>)}
                </select>
              </Cell>
            </div>
            {tender === "gift_card" && (
              <div className="flex items-end gap-2">
                <div className="flex-1"><Cell label={t("clinic.giftCard.code")}><input value={code} onChange={(e) => { setCode(e.target.value); setCard(null); }} className={`font-mono uppercase ${inputClass}`} /></Cell></div>
                <button
                  type="button" className={outline} disabled={busy || !code.trim()}
                  onClick={() => start(async () => {
                    const result = await giftCardLookupAction(code);
                    if (!result.ok) return setFailure(result);
                    setFailure(null); setCard(result.data); setAmount(Math.min(result.data.balance, owed));
                  })}
                >
                  {t("clinic.giftCard.check")}
                </button>
              </div>
            )}
            {card && <p className="text-sm font-medium">{t("clinic.giftCard.has", { amount: formatMoney(card.balance) })}</p>}
            {tender === "pay_later" && <p className="text-sm text-muted">{t("clinic.checkout.payLaterHint")}</p>}
            <Cell label={t("clinic.checkout.comment")}><input value={comment} maxLength={200} onChange={(e) => setComment(e.target.value)} className={inputClass} /></Cell>
            {over > 0 && owed > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-2 px-3 text-sm">
                <label className="flex min-h-11 items-center gap-2.5"><input type="checkbox" checked={toTip} onChange={(e) => setToTip(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" />{t("clinic.checkout.toTip")}</label>
                <span className="tabular font-semibold">{t(toTip ? "clinic.checkout.tipIs" : "clinic.checkout.changeIs", { amount: formatMoney(over) })}</span>
              </div>
            )}
            <div className="flex flex-wrap justify-between gap-2">
              <button type="button" className={outline} onClick={onBack} disabled={busy}>{t("common.back")}</button>
              <button type="button" className={payments.length && owed === 0 ? outline : pill} disabled={!mayAdd || busy} onClick={addPayment}>{t("clinic.checkout.addPayment")}</button>
            </div>
          </div>
          {payments.length > 0 && (
            <ul className="divide-y divide-rule border-t border-rule">
              {payments.map((p, i) => (
                <li key={`${p.tender}-${i}`} className="flex items-center justify-between gap-2 px-4 py-1 text-sm">
                  <span className="min-w-0">{t(`clinic.tender.${p.tender}`)}{p.comment ? <span className="text-muted"> · {p.comment}</span> : null}</span>
                  <span className="flex items-center"><span className="tabular font-medium">{formatMoney(p.amount)}</span>
                    <button type="button" className={iconButton} aria-label={t("clinic.checkout.removePayment")} onClick={() => { setPayments(payments.filter((_, x) => x !== i)); setChange(0); }}><Icon name="trash" size={18} /></button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {people.length > 0 && (
          <Panel title={t("clinic.checkout.tips")}>
            <div className="grid grid-cols-2 items-end gap-2.5 p-4 sm:grid-cols-[1fr_9rem_1fr_auto]">
              <Cell label={t("clinic.book.with")}>
                <select value={tipFor} onChange={(e) => setTipFor(e.target.value)} className={inputClass}>
                  {people.map((id) => <option key={id} value={id}>{choices.employees.find((e) => e.id === id)?.name ?? rows.find((r) => r.employeeId === id)?.name}</option>)}
                </select>
              </Cell>
              <Cell label={t("clinic.checkout.amount")}><MoneyInput value={tipAmount} label={t("clinic.checkout.amount")} onChange={setTipAmount} /></Cell>
              <Cell label={t("clinic.checkout.tipHow")}>
                <select value={tipKind} onChange={(e) => setTipKind(e.target.value as Tip["kind"])} className={inputClass}>
                  <option value="withheld">{t("clinic.checkout.tipWithheld")}</option>
                  <option value="direct">{t("clinic.checkout.tipDirect")}</option>
                </select>
              </Cell>
              <button type="button" className={outline} disabled={!tipAmount} onClick={() => { setTips([...tips, { employeeId: tipFor, amount: tipAmount!, kind: tipKind }]); setTipAmount(null); }}>{t("clinic.checkout.add")}</button>
            </div>
            {tips.length > 0 && (
              <ul className="divide-y divide-rule border-t border-rule">
                {tips.map((x, i) => (
                  <li key={`${x.employeeId}-${i}`} className="flex items-center justify-between px-4 py-1 text-sm">
                    <span>{choices.employees.find((e) => e.id === x.employeeId)?.name} <span className="text-muted">· {t(x.kind === "direct" ? "clinic.checkout.tipDirect" : "clinic.checkout.tipWithheld")}</span></span>
                    <span className="flex items-center"><span className="tabular font-medium">{formatMoney(x.amount)}</span>
                      <button type="button" className={iconButton} aria-label={t("clinic.checkout.removeTip")} onClick={() => setTips(tips.filter((_, y) => y !== i))}><Icon name="trash" size={18} /></button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>
      <Panel title={t("clinic.checkout.summary")} className="lg:sticky lg:top-24">
        <dl className="flex flex-col gap-2 p-4 text-sm">
          {rows.map((r) => (
            <div key={r.key} className="flex justify-between gap-3"><dt className="min-w-0 text-muted">{lineName(t, r)}{r.qty > 1 ? ` × ${r.qty}` : ""}</dt><dd className="tabular shrink-0">{r.redeems ? t("clinic.ticket.prepaid") : formatMoney(net(r))}</dd></div>
          ))}
          <div className="border-t border-rule" />
          {totals.tax > 0 && <Sum label={t("clinic.checkout.tax")} value={totals.tax} />}
          {held > 0 && <Sum label={t("clinic.checkout.tips")} value={held} />}
          <Sum label={t("common.total")} value={totals.total + held} strong />
          {totals.paid > 0 && <Sum label={t("clinic.checkout.deposit")} value={-totals.paid} />}
          {offered > 0 && <Sum label={t("clinic.checkout.paidNow")} value={-offered} />}
          <Sum label={t("clinic.checkout.owed")} value={owed} strong />
          {change > 0 && <Sum label={t("clinic.checkout.change")} value={change} />}
          {due < 0 && <p className="text-xs text-muted">{t("clinic.checkout.overpaid", { amount: formatMoney(-due) })}</p>}
        </dl>
        <div className="flex flex-col gap-2 p-4 pt-0">
          <Refusal failure={failure} />
          {failure?.code === "consumables_short" ? (
            <button type="button" className={pill} disabled={busy} onClick={() => close(true)}>{t("clinic.checkout.closeShort")}</button>
          ) : (
            <button type="button" className={pill} disabled={busy || offered !== Math.max(due, 0)} onClick={() => close(false)}>{busy ? t("common.loading") : t("clinic.checkout.close")}</button>
          )}
          {payments.length > 0 && owed > 0 && !payments.some((p) => p.tender === "pay_later")
            ? <button type="button" className={outline} disabled={busy} onClick={keepAsDeposit}>{t("clinic.checkout.keepDeposit")}</button>
            : payments.length === 0 && <Link href="/clinic/checkout" className={plain}>{t("clinic.checkout.saveOpen")}</Link>}
        </div>
      </Panel>
    </div>
  );
}
