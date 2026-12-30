import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listPlans, readMembership } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { formatDate, formatExpiry } from "@/lib/format/date";
import { formatMoney, formatRateBps } from "@/lib/format/money";
import { Records } from "../../../_ui/lists";
import { Panel, RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { StateTag } from "../parts";
import { MembershipActions } from "./MembershipActions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.memberships") };
}

export default async function MembershipPage({ params, searchParams }: PageProps<"/clinic/memberships/[id]">) {
  const session = await requirePermission("clinic.checkout");
  const { id } = await params;
  const usage = (await searchParams).tab === "usage";
  const [m, t, locale] = await Promise.all([readMembership(id).catch(() => null), getTranslations(), getLocale() as Promise<"id" | "en">]);
  if (!m) notFound();
  const plans = usage ? [] : [...(await listPlans()), ...(await listPlans({ archived: true }))];
  const included = plans.find((p) => p.id === m.planId)?.services ?? [];
  const day = (value: string | null) => (value ? formatExpiry(value, locale) : "–");
  const fact = (label: string, value: React.ReactNode) => (
    <div key={label} className="min-w-0 text-sm"><dt className="text-xs text-muted">{label}</dt><dd className="tabular mt-0.5 break-words">{value}</dd></div>
  );
  const facts = "grid grid-cols-2 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-3";
  const at = `/clinic/memberships/${id}`;
  // The period being used now is the one a refund would be about.
  const paidFor = m.periods.find((p) => !p.voidedAt)?.ticketId ?? null;
  return (
    <>
      <RecordBar
        over={t("clinic.membership.view")} title={m.name} close="/clinic/memberships"
        tabs={[{ href: at, label: t("clinic.membership.overview"), current: !usage }, { href: `${at}?tab=usage`, label: t("clinic.membership.billing"), current: usage }]}
      />
      <div className={column}>
        {usage ? (
          <Panel title={t("clinic.membership.billing")}>
            <Records
              columns={[{ label: t("clinic.membership.period") }, { label: t("clinic.giftCard.ticket") }, { label: t("clinic.membership.paidOn") }, { label: t("clinic.membership.used") }]}
              rows={m.periods.map((p) => ({
                key: p.id, href: `/clinic/tickets/${p.ticketId}`, faint: p.voidedAt != null,
                cells: [
                  <span key="p" className={`tabular ${p.voidedAt ? "line-through" : ""}`}>{day(p.startsOn)} – {day(p.endsOn)}</span>, <span key="t" className="tabular">{p.ticket}</span>, p.closedAt ? <span key="d" className="tabular">{formatDate(p.closedAt, locale)}</span> : "",
                  m.uses.filter((u) => u.periodId === p.id).map((u) => `${u.service}${u.qty > 1 ? ` × ${u.qty}` : ""} (${formatDate(u.createdAt, locale)})`).join(", ") || t("clinic.membership.noUses"),
                ],
              }))}
              empty={t("clinic.membership.noUses")}
            />
          </Panel>
        ) : (
          <>
            <Panel title={t("clinic.client.basic")} actions={<StateTag state={m.state} label={t(`clinic.membership.state.${m.state}`)} />}>
              <dl className={facts}>
                {fact(t("common.price"), `${formatMoney(m.price)} ${t("clinic.membership.every", { n: m.everyMonths })}`)}
                {fact(t("clinic.membership.started"), day(m.startedOn))}
                {fact(t("clinic.membership.paidUntilLabel"), day(m.paidUntil))}
                {m.pausedOn && fact(t("clinic.membership.pausedOn"), `${day(m.pausedOn)} – ${m.resumesOn ? day(m.resumesOn) : "…"}`)}
                {m.endedOn && fact(t("clinic.membership.endedOn"), day(m.endedOn))}
                {m.endReason && fact(t("common.reason"), m.endReason)}
                {fact(t("clinic.membership.soldBy"), m.soldBy)}
              </dl>
            </Panel>
            <Panel title={t("clinic.membership.details")}>
              <p className="px-5 pb-3 text-sm">{t("clinic.membership.detailsHint")}</p>
              <dl className={`${facts} pb-2!`}>{fact(t("clinic.membership.productDiscount"), formatRateBps(m.productDiscountBps))}{fact(t("clinic.membership.serviceDiscount"), formatRateBps(m.serviceDiscountBps))}</dl>
              <Records
                columns={[{ label: t("common.name") }, { label: t("clinic.membership.numberOf"), end: true }]}
                rows={included.map((s) => ({ key: s.serviceId, cells: [s.name, s.qty === 0 ? t("clinic.membership.unlimited") : <span key="q" className="tabular">{s.qty}</span>] }))}
                empty={t("clinic.membership.noServices")}
              />
            </Panel>
            <Panel title={<>{t("clinic.membership.member")} {can(session.grant, "clinic.clients") && <Link className="ml-2 text-sm text-accent hover:underline" href={`/clinic/clients/${m.client.id}`}>{t("clinic.client.viewProfile")}</Link>}</>}>
              <dl className={facts}>
                {fact(t("common.name"), m.client.name)}{fact(t("clinic.client.phone"), m.client.phone ?? "–")}{fact(t("clinic.client.clientNumber"), m.client.number)}
                {fact(t("clinic.client.email"), m.client.email ?? "–")}{fact(t("clinic.client.address"), m.client.address ?? "–")}
              </dl>
            </Panel>
            <MembershipActions id={m.id} state={m.state} comment={m.comment ?? ""} endsAtPeriod={m.endsAtPeriod} paidUntil={m.paidUntil} refundTicket={paidFor} />
          </>
        )}
      </div>
    </>
  );
}
