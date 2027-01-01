"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { formatClock } from "@/lib/attendance/schedule";
import type { TicketDiscountInput } from "@/lib/clinic/promotions";
import type { BookingChoices, ClientSummary, TicketDetail } from "@/lib/dal/clinic/book";
import type { CheckoutOffers } from "@/lib/dal/clinic/checkout";
import { formatMoney } from "@/lib/format/money";
import { loadClient, saveLinesAction } from "../../actions";
import type { Failure } from "../../result";
import { ClientPicker, type PickedClient } from "../../../_ui/ClientPicker";
import { MoneyInput, Switch } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { lineName } from "../../../_ui/line-name";
import { Panel, Refusal } from "../../../_ui/parts";
import { outline, primary, plain } from "../../../_ui/styles";
import { longDay } from "../../../_ui/time";
import { ClientHead } from "../../_book/ClientHead";
import { termsFor } from "../../_book/shared";
import { AddItems, type NewRow } from "../_parts/AddItems";
import { BatchPick } from "../_parts/BatchPick";
import { PercentInput, Promotions, RewardDialog, TicketDiscount } from "../_parts/Discounts";
import { CheckoutBar, CheckoutBody } from "../_parts/Frame";
import { Payment } from "../_parts/Payment";
import { coverKey, net, priceRows, rowsOf, toInput, type Row, type SoldPackage } from "../_parts/rows";
import { BillLines, Sum, type SummaryLine } from "../_parts/Summary";

/** Lines somebody can be credited with selling. */
const SOLD: ReadonlyArray<Row["kind"]> = ["product", "package", "membership"];

type Rights = { price: boolean; addClient: boolean; products: boolean; batch: boolean; scan: boolean; manage: boolean; refund: boolean };
/** One way a line can already be paid for. */
type Cover = { key: string; label: string; left: number };

export function Checkout({ ticket, choices, offers, group, rights }: {
  ticket: TicketDetail;
  choices: BookingChoices;
  offers: CheckoutOffers;
  /** Opened from a group checkout: back there when it is saved. */
  group: string[] | null;
  rights: Rights;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [client, setClient] = useState<PickedClient | null>(ticket.client && { id: ticket.client.id, name: ticket.client.name, phone: ticket.client.phone });
  const [summary, setSummary] = useState<ClientSummary | null>(ticket.client);
  const [changing, setChanging] = useState(false);
  const [rows, setRows] = useState<Row[]>(() => rowsOf(ticket));
  const [removed, setRemoved] = useState<Row[]>([]);
  const [packs, setPacks] = useState<SoldPackage[]>([]);
  const [chosen, setChosen] = useState<TicketDiscountInput>(ticket.offers);
  const [rewarding, setRewarding] = useState(false);
  /** Shows what each service uses up. */
  const [backbar, setBackbar] = useState(false);
  const [paid, setPaid] = useState(ticket.totals.paid);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();

  const serviceOf = (id: string | null) => choices.services.find((s) => s.id === id);
  const timeOf = (r: Row) => {
    const line = ticket.lines.find((l) => l.id === r.lineId);
    return line?.start == null ? null : `${formatClock(line.start)} – ${formatClock(line.start + (line.minutes ?? 0))}`;
  };
  const taxesOf = (kind: Row["kind"], refId: string | null) =>
    kind === "service" ? offers.serviceTaxes.filter((x) => x.serviceId === refId).map(({ id, name, rateBps }) => ({ id, name, rateBps })) : [];

  const set = (key: string, change: Partial<Row>) => {
    setFailure(null);
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));
  };
  const add = (fresh: NewRow[]) => {
    setFailure(null);
    setRows((all) => fresh.reduce<Row[]>((list, row) => {
      const cover = row.cover ?? null;
      const mergeable = !["gift_card", "credit", "membership"].includes(row.kind) && !row.prepaid;
      const same = mergeable && list.find((r) => r.lineId == null && r.kind === row.kind && r.refId === row.refId && r.cover === cover && !r.prepaid);
      if (same) return list.map((r) => (r === same ? { ...r, qty: r.qty + row.qty } : r));
      // Whoever treats the client is usually who sold it too.
      const seller = SOLD.includes(row.kind) ? (list.find((r) => r.kind === "service")?.employeeId ?? null) : null;
      return [...list, {
        taxable: false, prepaid: null, membershipId: null, ...row, employeeId: row.employeeId ?? seller, cover,
        key: `new-${crypto.getRandomValues(new Uint32Array(2)).join("-")}`, lineId: null, discount: 0, listPrice: row.price,
        extraTaxes: taxesOf(row.kind, row.refId),
      }];
    }, all));
  };
  /** The price of a line once nothing covers it. */
  const fullPrice = (r: Row) => (r.kind === "service" && serviceOf(r.refId) ? termsFor(serviceOf(r.refId), r.employeeId).price : r.listPrice);
  const remove = (row: Row) => {
    if (row.lineId) setRemoved([...removed, row]);
    // What a package on this ticket was covering is no longer paid for.
    const gone = row.prepaid ? coverKey.prepaid : row.kind === "package" ? coverKey.package(row.refId!) : null;
    setRows(rows.filter((r) => r !== row).map((r) => (gone && r.cover === gone ? { ...r, cover: null, price: fullPrice(r) } : r)));
  };
  const pickClient = (next: PickedClient | null) => {
    setClient(next);
    setChanging(next == null);
    setSummary(null);
    // Sessions, points and promotions belong to the client they were given to.
    setRows((all) => all.map((r) => (r.cover?.startsWith("session:") || r.cover?.startsWith("membership:") ? { ...r, cover: null, price: fullPrice(r) } : r)));
    setChosen((c) => ({ ...c, promotionIds: [], rewardIds: [], skipStanding: false }));
    if (next) void loadClient(next.id).then((r) => { if (r.ok) setSummary(r.data as ClientSummary); });
  };

  /** Everything that could cover this line: what the client owns, and what this ticket sells. */
  const coversFor = (row: Row): Cover[] => {
    if (row.kind !== "service" && row.kind !== "product") return [];
    const used = (key: string) => rows.filter((r) => r !== row && r.cover === key && r.refId === row.refId).reduce((sum, r) => sum + r.qty, 0);
    const found: Cover[] = [];
    for (const s of summary?.sessions ?? []) {
      if ((row.kind === "service" ? s.serviceId : s.productId) !== row.refId) continue;
      const key = coverKey.session(s.itemId);
      found.push({ key, left: s.left - used(key), label: t("clinic.checkout.useSession", { name: s.packageName, left: s.left - used(key) }) });
    }
    if (row.kind === "service" && summary?.membership) {
      const visit = summary.membership.visits.find((v) => v.serviceId === row.refId);
      const key = coverKey.membership(summary.membership.id);
      if (visit) found.push({ key, left: visit.left - used(key), label: visit.unlimited ? t("clinic.checkout.useUnlimited", { name: summary.membership.name }) : t("clinic.checkout.useSession", { name: summary.membership.name, left: visit.left - used(key) }) });
    }
    for (const pack of rows.filter((r) => r.kind === "package")) {
      const key = pack.prepaid ? coverKey.prepaid : coverKey.package(pack.refId!);
      const inside = pack.prepaid
        ? (pack.prepaid.serviceId === row.refId ? pack.prepaid.qty : 0)
        : packs.find((p) => p.id === pack.refId)?.[row.kind === "service" ? "services" : "products"].find((i) => ("serviceId" in i ? i.serviceId : i.itemId) === row.refId)?.qty ?? 0;
      if (inside > 0) found.push({ key, left: inside * pack.qty - used(key), label: t("clinic.checkout.useSold", { name: pack.name }) });
      // Saved earlier, so what is in it is not known here; the server checks.
      else if (row.cover === key) found.push({ key, left: row.qty, label: t("clinic.checkout.useSold", { name: pack.name }) });
    }
    return found.filter((c) => c.left >= row.qty || c.key === row.cover);
  };
  /** Prepaid visits not on the ticket yet, one press away. */
  const ready = [
    ...(summary?.sessions ?? []).map((s) => ({ key: coverKey.session(s.itemId), kind: s.serviceId ? "service" as const : "product" as const, refId: s.serviceId ?? s.productId, name: s.serviceName, from: s.packageName, left: s.left as number | null })),
    ...(summary?.membership?.visits ?? []).map((v) => ({ key: coverKey.membership(summary!.membership!.id), kind: "service" as const, refId: v.serviceId as string | null, name: serviceOf(v.serviceId)?.name ?? v.name, from: summary!.membership!.name, left: v.unlimited ? null : v.left })),
  ].filter((x) => (x.left == null || x.left > rows.filter((r) => r.cover === x.key && r.refId === x.refId).reduce((s, r) => s + r.qty, 0)) && (x.kind === "service" ? serviceOf(x.refId) : rights.products));

  const { result, totals } = priceRows(rows, offers, summary?.standing ?? null, chosen);
  const lines: SummaryLine[] = rows.map((r) => ({ key: r.key, kind: r.kind, name: r.name, qty: r.qty, amount: net(r), covered: r.cover != null }));

  const save = (then: () => void) =>
    start(async () => {
      // A reward whose item has gone is not an error to show: it comes off.
      const discounts = { ...chosen, rewardIds: chosen.rewardIds.filter((id) => !result.unusedRewards.includes(id)) };
      const saved = await saveLinesAction({ ticketId: ticket.id, clientId: client?.id ?? null, ...toInput(rows, removed), discounts });
      if (!saved.ok) return setFailure(saved);
      setFailure(null);
      setRemoved([]);
      setChosen(discounts);
      // Both sides use the same functions; if a price moved underneath, look again.
      if (saved.data.total !== totals.total) return setFailure({ ok: false, error: "clinic.errors.ticket_changed", code: "ticket_changed" });
      then();
    });

  const points = summary?.points ?? null;
  const balance = summary?.balance ?? 0;
  const name = client?.name ?? t("clinic.book.walkIn");
  if (step === 2) {
    return (
      <>
        <CheckoutBar over={t("clinic.nav.checkout")} title={name} step={2} back={() => setStep(1)} />
        <Payment
          ticketIds={[ticket.id]} clinicId={ticket.branchId} payerClientId={null} bill={<BillLines lines={lines} parts={result.parts} totals={totals} />}
          total={totals.total} paid={paid} onPaid={(amount) => setPaid((p) => p + amount)}
          people={rows.map((r) => r.employeeId).filter((id): id is string => id != null)} employees={choices.employees}
          options={offers.payments} tipOffer={offers.tips} servicesTotal={rows.filter((r) => r.kind === "service" && !r.cover).reduce((s, r) => s + r.qty * r.price - (result.byLine.get(r.key) ?? 0), 0)} balance={client ? balance : null} hasClient={client != null} onBack={() => setStep(1)}
        />
      </>
    );
  }
  const buyer = client ? summary : null;
  const groups = [...new Set(rows.map((r) => r.kind))].map((kind) => ({ kind, rows: rows.filter((r) => r.kind === kind) }));
  return (
    <>
      <CheckoutBar over={t("clinic.nav.checkout")} title={name} step={1} back={group ? `/clinic/checkout/group?tickets=${group.join(",")}` : "/clinic/checkout"} />
      <CheckoutBody
        side={
          <>
            <dl className="flex flex-col gap-2.5 text-sm">
              {rows.length === 0 ? <p className="py-6 text-center text-faint">{t("clinic.checkout.noItems")}</p> : <BillLines lines={lines} parts={result.parts} totals={totals} />}
              {paid > 0 && <Sum label={t("clinic.checkout.deposit")} value={-paid} />}
              <Sum label={t("common.total")} value={totals.total - paid} strong />
            </dl>
            <Promotions offers={offers} rows={rows} client={buyer} value={chosen} mayManage={rights.manage} onChange={setChosen} />
            <TicketDiscount client={buyer} value={chosen} mayPrice={rights.price} onChange={setChosen} />
            <Refusal failure={failure} />
            {group ? (
              <button type="button" className={`${primary} h-11 w-full`} disabled={busy || rows.length === 0} onClick={() => save(() => router.push(`/clinic/checkout/group?tickets=${group.join(",")}`))}>{t("clinic.checkout.saveToGroup")}</button>
            ) : (
              <div className="flex flex-col gap-2">
                <button type="button" className={`${primary} h-11 w-full`} disabled={busy || rows.length === 0} onClick={() => save(() => setStep(2))}>{busy ? t("common.loading") : t("clinic.checkout.proceed")}</button>
                <button type="button" className={plain} disabled={busy || rows.length === 0} onClick={() => save(() => router.push("/clinic/checkout"))}>{t("clinic.checkout.saveOpen")}</button>
              </div>
            )}
          </>
        }
      >
        <Panel className="p-4 sm:p-5">
          <h2 className="mb-2 text-lg">{t("clinic.checkout.client")}</h2>
          {client && !changing ? (summary ? (
            <ClientHead
              client={summary} rights={{ addClient: rights.addClient, records: false }}
              actions={<button type="button" className="text-sm text-accent hover:underline" onClick={() => setChanging(true)}>{t("clinic.checkout.changeClient")}</button>}
              reward={points ? <button type="button" className="ml-2 text-accent hover:underline" onClick={() => setRewarding(true)}>{t("clinic.checkout.redeem")}</button> : undefined}
              under={
                <p className="mt-2 flex flex-wrap gap-x-5 text-sm">
                  {!group && <Link className="inline-flex min-h-11 items-center text-accent hover:underline pointer-fine:min-h-0" href={`/clinic/checkout?select=${ticket.id}`}>{t("clinic.checkout.startGroup")}</Link>}
                  {balance < 0 && <button type="button" className="min-h-11 text-accent hover:underline pointer-fine:min-h-0" onClick={() => add([{ kind: "credit", name: "credit", refId: null, qty: 1, price: -balance }])}>{t("clinic.checkout.payOff")}</button>}
                </p>
              }
            />
          ) : <p className="py-6 text-muted">{client.name}</p>) : (
            <div className="max-w-md">
              <ClientPicker value={null} onChange={pickClient} canAdd={rights.addClient} />
              {client && <button type="button" className={`${plain} -ml-2`} onClick={() => setChanging(false)}>{t("common.cancel")}</button>}
              {!client && !group && <p className="mt-1 text-sm"><Link className="inline-flex min-h-11 items-center text-accent hover:underline pointer-fine:min-h-8" href={`/clinic/checkout?select=${ticket.id}`}>{t("clinic.checkout.startGroup")}</Link></p>}
            </div>
          )}
        </Panel>
        <Panel className="@container p-4 sm:p-5">
          <h2 className="mb-2.5 text-lg">{longDay(ticket.day ?? offers.today, locale)}</h2>
          <AddItems
            choices={choices} offers={offers} client={buyer} products={rights.products} scanning={rights.scan} onAdd={add} onPackage={(p) => setPacks([...packs.filter((x) => x.id !== p.id), p])}
            refund={rights.refund ? (client ? `/clinic/tickets?client=${client.id}` : "/clinic/tickets") : null}
          >
            <Switch on={backbar} onChange={setBackbar}>{t("clinic.book.backbar")}</Switch>
          </AddItems>
          {ready.length > 0 && (
            <div className="mt-2 border-t border-rule pt-3">
              <p className="mb-1.5 text-sm text-muted">{t("clinic.checkout.ready")}</p>
              <div className="flex flex-wrap gap-2">
                {ready.map((x) => (
                  <button
                    key={`${x.key}-${x.refId}`} type="button" className={`${outline} h-auto flex-col items-start! gap-0! py-1.5 text-left`}
                    onClick={() => add([{ kind: x.kind, name: x.name, refId: x.refId, employeeId: x.kind === "service" ? (serviceOf(x.refId)?.employeeIds?.[0] ?? choices.employees[0]?.id ?? null) : null, qty: 1, price: 0, taxable: false, cover: x.key }])}
                  >
                    <span>{x.name}</span>
                    <span className="text-xs font-normal text-muted">{x.from} · {x.left == null ? t("clinic.membership.unlimited") : t("clinic.checkout.left", { n: x.left })}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {rows.length === 0 ? (
            <p className="py-10 text-center text-faint">{t("clinic.checkout.noneSelected")}<span className="block text-sm">{t("clinic.checkout.empty")}</span></p>
          ) : groups.map(({ kind, rows: of }, i) => (
            <section key={kind} aria-label={t(`clinic.lines.${kind}`)} className="mt-3 border-t border-rule">
              <div className={`${cells} text-sm text-muted`}>
                <h3 className="py-2">{t(`clinic.lines.${kind}`)}</h3>
                {i === 0 ? heads.map((key) => <span key={key} className={`${cell} py-2 @max-2xl:hidden`}>{t(key)}</span>) : heads.map((key) => <span key={key} aria-hidden="true" className={`${cell} @max-2xl:hidden`} />)}
              </div>
              {of.map((r) => (
                <ItemRow
                  key={r.key} row={r} choices={choices} mayPrice={rights.price} mayBatch={rights.batch} covers={coversFor(r)}
                  time={timeOf(r)} supplies={backbar && r.kind === "service" ? (serviceOf(r.refId)?.supplies ?? []) : null}
                  off={(result.byLine.get(r.key) ?? 0) - (r.cover ? 0 : r.discount)}
                  onChange={(change) => {
                    // Somebody else may charge something of their own, unless the price was typed.
                    const own = r.kind === "service" && change.employeeId && !r.lineId && !r.cover && r.price === fullPrice(r) ? termsFor(serviceOf(r.refId), change.employeeId).price : null;
                    set(r.key, own == null ? change : { ...change, price: own, listPrice: own });
                  }}
                  onCover={(cover) => set(r.key, cover ? { cover, price: 0, discount: 0 } : { cover: null, price: fullPrice(r) })}
                  onRemove={() => remove(r)}
                />
              ))}
            </section>
          ))}
        </Panel>
      </CheckoutBody>
      {rewarding && points != null && <RewardDialog offers={offers} rows={rows} points={points} value={chosen} onChange={setChosen} onClose={() => setRewarding(false)} />}
    </>
  );
}

const heads = ["common.quantity", "clinic.checkout.regularPrice", "clinic.checkout.discount", "clinic.checkout.totalPrice"] as const;
const cells = "@2xl:grid @2xl:grid-cols-[minmax(0,1fr)_5.5rem_8.5rem_9.5rem_7rem]";
const cell = "@2xl:border-l @2xl:border-rule @2xl:px-2.5";

function ItemRow({ row, choices, covers, off, time, supplies, mayPrice, mayBatch, onChange, onCover, onRemove }: {
  row: Row; choices: BookingChoices; covers: Cover[];
  /** What the automatic discounts take off this line. */
  off: number;
  time: string | null;
  /** What the service uses up, when that is being shown. */
  supplies: BookingChoices["services"][number]["supplies"] | null;
  mayPrice: boolean;
  mayBatch: boolean;
  onChange: (change: Partial<Row>) => void; onCover: (cover: string | null) => void; onRemove: () => void;
}) {
  const t = useTranslations();
  const money = row.kind === "gift_card" || row.kind === "credit";
  const fixed = money || row.kind === "membership";
  const side = (label: string, children: ReactNode) => (
    <div className={`${cell} flex items-center gap-3 py-1 text-sm @2xl:block`}><span className="w-28 shrink-0 text-muted @2xl:hidden">{label}</span><div className="min-w-0 flex-1">{children}</div></div>
  );
  return (
    <div className={`${cells} pb-2`}>
      <div className="min-w-0 pb-2 @2xl:pr-3">
        <p className="flex min-h-9 items-center gap-1.5 text-accent">
          <button type="button" aria-label={t("clinic.checkout.remove", { name: lineName(t, row) })} onClick={onRemove} className="-ml-1.5 flex h-11 w-7 shrink-0 items-center justify-center pointer-fine:h-7"><Icon name="close" size={16} /></button>
          <span className="min-w-0">{lineName(t, row)}</span>
        </p>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-sm @2xl:pl-6">
          {(row.prepaid || row.membershipId) && <span className="col-span-2 text-xs text-muted">{t(row.prepaid ? "clinic.line.prepaid" : "clinic.line.renewal")}</span>}
          {time && <><span className="flex items-center gap-1.5"><Icon name="time" size={18} /> {t("clinic.book.at")}</span><span className="tabular">{time}</span></>}
          {(row.kind === "service" || SOLD.includes(row.kind)) && (
            <>
              <span className="flex items-center gap-1.5"><Icon name="employees" size={18} /> {t(row.kind === "service" ? "clinic.book.with" : "clinic.checkout.soldBy")}</span>
              <select value={row.employeeId ?? ""} aria-label={t(row.kind === "service" ? "clinic.book.with" : "clinic.checkout.soldBy")} onChange={(e) => onChange({ employeeId: e.target.value || null })} className={`w-full max-w-48 ${inputBase}`}>
                {row.kind !== "service" && <option value="">–</option>}
                {choices.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </>
          )}
          {row.kind === "product" && <BatchPick itemId={row.refId!} clinicId={choices.clinicId} batchId={row.batchId ?? null} reason={row.batchReason ?? ""} mayChoose={mayBatch} onChange={onChange} />}
          {covers.length > 0 && (
            <select value={row.cover ?? ""} onChange={(e) => onCover(e.target.value || null)} aria-label={t("clinic.checkout.usePrepaid")} className={`col-span-2 max-w-sm ${inputClass}`}>
              <option value="">{t("clinic.checkout.payNormally")}</option>
              {covers.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          )}
          {supplies && <span className="col-span-2 text-muted">{supplies.length ? supplies.map((s) => `${s.name} × ${s.qty * row.qty}`).join(", ") : t("clinic.book.noBackbar")}</span>}
        </div>
      </div>
      {side(t("common.quantity"), fixed ? <span className="tabular">{row.qty}</span> : (
        <input
          type="number" min={1} max={999} inputMode="numeric" value={row.qty} aria-label={t("common.quantity")} disabled={row.prepaid != null} className={`tabular w-full ${inputBase}`}
          onChange={(e) => onChange({ qty: Math.max(1, Math.min(999, Math.trunc(Number(e.target.value) || 1))) })}
        />
      ))}
      {side(t("clinic.checkout.regularPrice"), fixed ? <span className="tabular">{formatMoney(row.price)}</span> : <MoneyInput value={row.price} disabled={!mayPrice || row.cover != null} label={t("clinic.checkout.regularPrice")} onChange={(price) => onChange({ price: price ?? 0 })} />)}
      {side(t("clinic.checkout.discount"), fixed ? <span className="text-faint">–</span> : <DiscountInput gross={row.qty * row.price} value={row.discount} disabled={!mayPrice || row.cover != null} onChange={(discount) => onChange({ discount })} />)}
      {side(t("clinic.checkout.totalPrice"), (
        <span className="tabular font-bold @2xl:flex @2xl:min-h-9 @2xl:flex-col @2xl:justify-center">
          {row.cover ? t("clinic.ticket.prepaid") : formatMoney(net(row) - off)}
          {off > 0 && <span className="ml-2 text-xs font-normal text-faint line-through @2xl:ml-0">{formatMoney(net(row))}</span>}
        </span>
      ))}
    </div>
  );
}

/** Per cent or rupiah off one line; it is kept in rupiah either way. */
function DiscountInput({ gross, value, disabled, onChange }: { gross: number; value: number; disabled: boolean; onChange: (v: number) => void }) {
  const t = useTranslations();
  const [percent, setPercent] = useState(value === 0);
  return (
    <span className="flex">
      {percent
        ? <PercentInput bps={gross > 0 ? Math.round((value * 10_000) / gross) : 0} label={t("clinic.checkout.discount")} disabled={disabled} onChange={(bps) => onChange(Math.round((gross * bps) / 10_000))} className="min-w-0 rounded-r-none" />
        : <MoneyInput value={value || null} disabled={disabled} label={t("clinic.checkout.discount")} onChange={(v) => onChange(Math.min(v ?? 0, gross))} className="w-full rounded-r-none" />}
      <select value={percent ? "%" : "Rp"} disabled={disabled} aria-label={t("clinic.checkout.discountBy")} onChange={(e) => setPercent(e.target.value === "%")} className={`-ml-px w-15 shrink-0 rounded-l-none px-1.5! ${inputBase}`}>
        <option value="%">%</option>
        <option value="Rp">Rp</option>
      </select>
    </span>
  );
}
