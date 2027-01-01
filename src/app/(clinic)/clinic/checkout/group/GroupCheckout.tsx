"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { ClinicOptions } from "@/lib/clinic/options";
import type { TicketDetail } from "@/lib/dal/clinic/book";
import { formatMoney } from "@/lib/format/money";
import { inputClass } from "@/app/(clinic)/_ui/form";
import { promoteGroupAction } from "../../actions";
import type { Failure } from "../../result";
import { Check } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { lineName } from "../../../_ui/line-name";
import { Avatar, Panel, Refusal } from "../../../_ui/parts";
import { primary, plain } from "../../../_ui/styles";
import { CheckoutBar, CheckoutBody } from "../_parts/Frame";
import { Payment } from "../_parts/Payment";
import { BillLines, Sum } from "../_parts/Summary";

/** A family paid for at once: each keeps its own ticket, one person pays. */
export function GroupCheckout({ tickets, first, promotions, employees, options, tips }: {
  tickets: TicketDetail[];
  /** The ticket whose client pays, as chosen on the way here. */
  first: string | null;
  promotions: Array<{ id: string; name: string }>;
  employees: Array<{ id: string; name: string }>;
  options: ClinicOptions["payments"];
  tips: ClinicOptions["tickets"];
}) {
  const t = useTranslations();
  const router = useRouter();
  const [paying, setPaying] = useState(false);
  const [gone, setGone] = useState<string[]>([]);
  const here = tickets.filter((x) => !gone.includes(x.id));
  const withClient = here.filter((x) => x.client);
  const [payer, setPayer] = useState(first);
  const payerNow = withClient.find((x) => x.id === payer) ?? withClient[0] ?? null;
  /** A promotion goes on every ticket, or on the one that pays. */
  const [everyone, setEveryone] = useState(true);
  const [left, setLeft] = useState(0);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const ids = here.map((x) => x.id);
  const total = here.reduce((sum, x) => sum + x.totals.total, 0);
  const paid = here.reduce((sum, x) => sum + x.totals.paid, 0);
  const empty = here.some((x) => x.lines.length === 0);
  const bill = here.map((x) => (
    <div key={x.id} className="flex flex-col gap-2 border-b border-rule pb-2.5">
      <p className="font-medium">{x.client?.name ?? t("clinic.book.walkIn")}</p>
      <BillLines
        lines={x.lines.map((l) => ({ key: l.id, kind: l.kind, name: l.name, qty: l.qty, amount: l.covered ? 0 : l.qty * l.unitPrice - l.manualDiscount, covered: l.covered }))}
        parts={x.discounts} totals={x.totals}
      />
    </div>
  ));

  const title = payerNow?.client?.name ?? t("clinic.book.walkIn");
  if (paying) {
    return (
      <>
        <CheckoutBar over={t("clinic.checkout.group")} title={title} step={2} back={() => setPaying(false)} />
        <Payment
          ticketIds={ids} clinicId={tickets[0].branchId} payerClientId={payerNow?.client?.id ?? null} bill={bill} total={total} paid={paid}
          people={here.flatMap((x) => x.lines.map((l) => l.employeeId)).filter((id): id is string => id != null)} employees={employees}
          options={options} tipOffer={tips} servicesTotal={here.flatMap((x) => x.lines).filter((l) => l.kind === "service").reduce((s, l) => s + (l.covered ? 0 : l.qty * l.unitPrice - l.discount), 0)} balance={payerNow?.client?.balance ?? null} hasClient={payerNow != null} onBack={() => setPaying(false)}
        />
      </>
    );
  }
  const target = everyone || !payerNow ? here : [payerNow];
  const promote = (promotionId: string, on: boolean) =>
    start(async () => {
      const result = await promoteGroupAction({ ticketIds: target.map((x) => x.id), promotionId, on });
      setFailure(result.ok ? null : result);
      setLeft(result.ok ? result.data.left : 0);
      // A change that went through brings the fresh page back with it.
      if (!result.ok) router.refresh();
    });
  return (
    <>
      <CheckoutBar over={t("clinic.checkout.group")} title={title} step={1} back="/clinic/checkout" />
      <CheckoutBody
        side={
          <>
            <dl className="flex flex-col gap-2.5 text-sm">
              {bill}
              {paid > 0 && <Sum label={t("clinic.checkout.deposit")} value={-paid} />}
              <Sum label={t("common.total")} value={total - paid} strong />
            </dl>
            <section className="border-y border-line py-2 text-sm">
              <h3 className="inline">{t("clinic.nav.promotions")}:</h3>
              {promotions.length === 0 ? <span className="text-faint italic"> {t("clinic.checkout.noPromotions")}</span> : (
                <>
                  <select value={everyone ? "all" : "payer"} aria-label={t("clinic.checkout.promoteWho")} onChange={(e) => setEveryone(e.target.value === "all")} className={`mt-1.5 ${inputClass}`}>
                    <option value="all">{t("clinic.checkout.promoteAll")}</option>
                    {payerNow && <option value="payer">{t("clinic.checkout.promotePayer", { name: payerNow.client!.name })}</option>}
                  </select>
                  {promotions.map((p) => (
                    <Check key={p.id} checked={target.every((x) => x.offers.promotionIds.includes(p.id))} disabled={busy} onChange={(on) => promote(p.id, on)}>{p.name}</Check>
                  ))}
                  {left > 0 && <p role="status" className="text-xs text-warning-ink">{t("clinic.checkout.promoteLeft", { n: left })}</p>}
                </>
              )}
            </section>
            <Refusal failure={failure} />
            <button type="button" className={`${primary} h-11 w-full`} disabled={empty || busy} onClick={() => setPaying(true)}>{t("clinic.checkout.proceed")}</button>
          </>
        }
      >
        {here.map((x) => (
          <Panel key={x.id} className="p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Avatar name={x.client?.name ?? "?"} />
              <div className="min-w-40 flex-1">
                <h2 className="text-lg leading-tight">{x.client?.name ?? t("clinic.book.walkIn")}</h2>
                <p className="tabular text-sm text-muted">{x.number}</p>
              </div>
              {x.id === payerNow?.id
                ? <span className="inline-flex min-h-9 items-center gap-1.5 text-sm"><Icon name="group" size={18} /> {t("clinic.checkout.payer")}</span>
                : x.client && <button type="button" className={plain} onClick={() => setPayer(x.id)}>{t("clinic.checkout.makePayer")}</button>}
              <Link className={plain} href={`/clinic/checkout/${x.id}?group=${ids.join(",")}`}>{t("clinic.checkout.editItems")}</Link>
              {here.length > 1 && <button type="button" className={plain} onClick={() => setGone([...gone, x.id])}>{t("clinic.checkout.leaveOut")}</button>}
            </div>
            <ul className="mt-3 divide-y divide-rule border-y border-rule text-sm">
              {x.lines.map((l) => (
                <li key={l.id} className="flex justify-between gap-4 py-2">
                  <span className="min-w-0">{lineName(t, l)}{l.qty > 1 ? ` × ${l.qty}` : ""}{l.employee && <span className="text-muted"> · {l.employee}</span>}</span>
                  <span className="tabular shrink-0">{l.covered ? t("clinic.ticket.prepaid") : formatMoney(l.qty * l.unitPrice - l.discount)}</span>
                </li>
              ))}
              {x.lines.length === 0 && <li className="py-2 text-critical">{t("clinic.errors.ticket_empty")}</li>}
            </ul>
            <p className="tabular pt-2 text-right text-sm font-bold">{formatMoney(x.totals.total)}</p>
          </Panel>
        ))}
      </CheckoutBody>
    </>
  );
}
