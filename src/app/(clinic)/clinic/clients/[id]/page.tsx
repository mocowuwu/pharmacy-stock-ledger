import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { Alert } from "@/app/(clinic)/_ui/form";
import { localDay } from "@/lib/attendance/schedule";
import { can } from "@/lib/auth/permissions";
import { ClinicError } from "@/lib/dal/clinic/book";
import { listForms } from "@/lib/dal/clinic/catalogue";
import { readClient } from "@/lib/dal/clinic/clients";
import { clientMessages, sendingState } from "@/lib/dal/clinic/messages";
import { readPoints } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate, formatDateTime, pharmacyTimezone, today as todayIn } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { whatsappLink } from "@/lib/clinic/phone";
import { Icon } from "../../../_ui/icons";
import { SendBy } from "../../../_ui/SendBy";
import { lineName } from "../../../_ui/line-name";
import { Records } from "../../../_ui/lists";
import { Avatar, Panel, StatusTag } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { AddReview } from "../../reviews/ReviewForms";
import { StateTag } from "../../memberships/parts";
import { SessionRow } from "./Prepaids";
import { ClientBar, PROFILE_TABS, type ProfileTab } from "./ClientBar";
import { ArchiveClient, BalanceForm, Notes, Photos, PointsForm, TreatmentRecords } from "./Tabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.clients") };
}

export default async function ClientPage({ params, searchParams }: PageProps<"/clinic/clients/[id]">) {
  const session = await requirePermission("clinic.clients");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const query = await searchParams;
  const profile = await readClient(id).catch((error) => {
    if (error instanceof ClinicError) return null;
    throw error;
  });
  if (!profile) notFound();
  const { client, stats, health } = profile;
  const name = `${client.firstName} ${client.lastName}`.trim();
  const tab: ProfileTab = query.tab === "messages" ? "messages" : PROFILE_TABS.find((x) => x === query.tab && x !== "personal" && (health || (x !== "records" && x !== "photos" && x !== "forms"))) ?? "overview";
  const locked = client.archivedAt != null || client.mergedInto != null;
  // What a treatment record can belong to: a visit that happened, or today's.
  const zone = pharmacyTimezone();
  const today = todayIn();
  const recordable = profile.visits
    .map((v) => ({ ...v, isToday: localDay(v.startsAt ?? v.createdAt, zone) === today }))
    // A ticket with no service on it only sold something.
    .filter((v) => v.services && (v.status === "closed" || v.status === "checked_in" || (v.status === "scheduled" && v.isToday)))
    .map((v) => ({ id: v.id, isToday: v.isToday, label: `${formatDateTime(v.startsAt ?? v.createdAt, locale)} · ${v.services}` }));
  const upcoming = profile.visits.filter((v) => (v.status === "scheduled" || v.status === "requested" || v.status === "checked_in") && v.startsAt);
  const past = profile.visits.filter((v) => !upcoming.includes(v));
  const points = tab === "overview" || tab === "balance" ? await readPoints(id) : null;
  const member = profile.memberships.find((m) => m.state !== "ended") ?? null;
  const mayBalance = can(session.grant, "clinic.balance");
  const formChoices = tab === "forms" ? await listForms() : [];
  const sending = await sendingState();
  const written = tab === "messages" || tab === "overview" ? await clientMessages(id) : [];
  const at = `/clinic/clients/${id}`;
  const when = (d: Date) => <span key="when" className="tabular">{formatDateTime(d, locale)}</span>;
  const visits = (rows: typeof profile.visits, empty: string, full = false) => (
    <Records
      columns={[{ label: t("clinic.profile.when") }, { label: t("clinic.line.service") }, { label: t("clinic.book.with") }, { label: t("common.status") }, ...(full ? [{ label: t("clinic.profile.ticketId") }, { label: t("common.total"), end: true }] : [])]}
      empty={empty}
      rows={rows.map((v) => ({
        // A visit at a clinic this account does not open is told, not linked.
        key: v.id, href: v.opens ? `/clinic/tickets/${v.id}` : undefined,
        cells: [when(v.startsAt ?? v.createdAt), <span key="v">{v.services}{v.clinic && <span className="block text-xs text-muted">{v.clinic}</span>}</span>, v.employees, <StatusTag key="s" status={v.status} />, ...(full ? [<span key="n" className="tabular">{v.number}</span>, v.total == null ? null : <span key="t" className="tabular">{formatMoney(v.total)}</span>] : [])],
      }))}
    />
  );
  /** What stood after each change, counted back from what stands now. */
  const running = <E extends { delta: number }>(entries: readonly E[], now: number) => {
    let left = now;
    return entries.map((e) => { const after = left; left -= e.delta; return { ...e, after }; });
  };
  const ledger = [{ label: t("clinic.profile.ticketId") }, { label: t("clinic.profile.when") }, { label: t("clinic.profile.adjustment"), end: true }, { label: t("clinic.profile.balanceShort"), end: true }, { label: t("clinic.book.with") }, { label: t("clinic.profile.comment") }];
  const ticketLink = (e: { ticketId: string | null; ticket: string | null; opens?: boolean }) => (e.opens === false ? e.ticket : e.ticketId ? <Link prefetch={false} key="ticket" className="tabular text-accent hover:underline" href={`/clinic/tickets/${e.ticketId}`}>{e.ticket}</Link> : "–");
  const link = "inline-flex min-h-11 items-center gap-1.5 text-accent hover:underline pointer-fine:min-h-8";
  const section = (title: string, body: ReactNode, more?: ReactNode) => (
    <section className="mt-5">
      <h3 className="flex flex-wrap items-center gap-x-3 text-[0.9375rem]">{title}{more}</h3>
      {body}
    </section>
  );

  return (
    <>
      <ClientBar profile={profile} tab={tab} />
      <div className={column}>
        {client.mergedInto && <Alert tone="warning">{t("clinic.client.mergedNote")} <Link prefetch={false} className="font-medium underline" href={`/clinic/clients/${client.mergedInto}`}>{t("clinic.client.viewProfile")}</Link></Alert>}
        {client.archivedAt && !client.mergedInto && <Alert tone="notice">{t("clinic.client.archivedNote")}</Alert>}
        {tab !== "notes" && profile.notes.filter((n) => n.popup).map((n) => (
          <p key={n.id} className="flex gap-2 rounded border border-warning/40 bg-warning-soft px-3 py-2 text-sm whitespace-pre-wrap text-warning-ink"><Icon name="note" size={18} /> {n.body}</p>
        ))}

        {tab === "overview" && (
          <Panel className="p-4 sm:p-5">
            <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
              <div className="flex min-w-60 flex-1 gap-4">
                <Avatar name={name} size="lg" />
                <div className="min-w-0 text-sm">
                  <h2 className="text-lg leading-snug">{name}</h2>
                  <p className="tabular flex min-h-7 items-center gap-2"><Icon name="phone" size={17} /> {client.phone ?? "–"}{client.phone && <a className="text-accent" aria-label="WhatsApp" title="WhatsApp" href={whatsappLink(client.phone, "")} target="_blank" rel="noreferrer"><Icon name="chat" size={17} /></a>}</p>
                  <p className="flex min-h-7 items-center gap-2"><Icon name="mail" size={17} /> <span className="min-w-0 truncate">{client.email ?? "–"}</span></p>
                </div>
              </div>
              <dl className="grid flex-1 basis-64 grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 border-line text-sm sm:border-l sm:pl-6">
                {points?.enabled && <><dt className="text-muted">{t("clinic.nav.loyalty")}</dt><dd className="tabular"><Link prefetch={false} href={`${at}?tab=balance`} className="hover:text-accent">{t("clinic.loyalty.points", { n: points.balance })}</Link></dd></>}
                <dt className="text-muted">{t("clinic.profile.balanceShort")}</dt><dd className={`tabular ${profile.balance < 0 ? "text-critical" : ""}`}><Link prefetch={false} href={`${at}?tab=balance`} className="hover:text-accent">{formatMoney(profile.balance)}</Link></dd>
                {member && <><dt className="text-muted">{t("clinic.line.membership")}</dt><dd><Link prefetch={false} href={`/clinic/memberships/${member.id}`} className="text-accent hover:underline">{member.name}</Link></dd></>}
                <dt className="text-muted">{t("clinic.profile.stat.visits")}</dt><dd className="tabular">{stats.visits}{stats.noShows > 0 && ` · ${t("clinic.profile.stat.noShows")}: ${stats.noShows}`}</dd>
                <dt className="text-muted">{t("clinic.profile.stat.spent")}</dt><dd className="tabular">{formatMoney(stats.spent)}</dd>
              </dl>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-5 text-sm">
              {!locked && can(session.grant, "clinic.book") && <Link prefetch={false} className={link} href={`/clinic?book=${id}`}><Icon name="book" size={17} /> {t("clinic.client.book")}</Link>}
              {!locked && sending.accounts && <SendBy what={{ kind: "invite", clientId: id }} label={t("clinic.message.invite")} phone={client.phone} email={client.email} mail={sending.mail} className={link} />}
              {!client.mergedInto && <ArchiveClient clientId={id} archived={client.archivedAt != null} />}
            </div>
            {profile.before.length > 0 && <p className="text-sm"><Link prefetch={false} className={link} href={`${at}?tab=history`}>{t("clinic.profile.before")}: {profile.before[0].all}</Link></p>}
            {section(t("clinic.profile.recent"), visits(past.slice(0, 5), t("clinic.profile.noVisits")), past.length > 5 && <Link prefetch={false} className="text-sm text-accent hover:underline" href={`${at}?tab=history`}>{t("clinic.profile.seeAll")}</Link>)}
            {section(t("clinic.profile.upcoming"), visits(upcoming.slice(0, 5), t("clinic.profile.noUpcoming")))}
            {profile.sent.length > 0 && section(t("clinic.referral.sentBy", { n: profile.sent.length }), (
              <p className="flex flex-wrap gap-x-4 text-sm">{profile.sent.slice(0, 20).map((s) => <Link prefetch={false} key={s.id} href={`/clinic/clients/${s.id}`} className={link}>{s.name}</Link>)}</p>
            ))}
            {section(t("clinic.profile.messages"), written.length === 0 ? <p className="px-3 py-4 text-sm text-muted italic">{t("clinic.message.noneYet")}</p> : (
              <ul className="mt-1 flex flex-col gap-2 text-sm">
                {written.slice(0, 3).map((m) => (
                  <li key={m.id} className="rounded bg-surface-2 px-3 py-2"><span className="tabular block text-xs text-muted">{formatDateTime(m.sentAt ?? m.createdAt, locale)} · {t(`clinic.channel.${m.channel}`)}</span>{t(`clinic.message.kind.${m.kind}`)}{m.subject ? `: ${m.subject}` : ""}</li>
                ))}
              </ul>
            ), <Link prefetch={false} className="text-sm text-accent hover:underline" href={`${at}?tab=messages`}>{t("clinic.profile.conversation")}</Link>)}
          </Panel>
        )}
        {tab === "history" && (
          <>
            <Panel title={t("clinic.profile.history")} className="px-2 pb-2">{visits(profile.visits, t("clinic.profile.noVisits"), true)}</Panel>
            {profile.before.length > 0 && (
              <Panel title={t("clinic.profile.before")} className="px-2 pb-2">
                <Records
                  columns={[{ label: t("common.date") }, { label: t("clinic.line.service") }, { label: t("clinic.line.product") }, { label: t("clinic.book.with") }, { label: t("clinic.profile.ticketId") }, { label: t("common.total"), end: true }]}
                  empty=""
                  rows={profile.before.map((v) => ({
                    key: v.id,
                    cells: [<span key="d" className="tabular">{formatDate(v.day, locale)}</span>, v.services, v.products, v.employees, <span key="n" className="tabular">{v.number}</span>, <span key="t" className="tabular">{formatMoney(v.total)}</span>],
                  }))}
                />
                {profile.before[0].all > profile.before.length && <p className="px-3 text-sm text-muted">{t("clinic.profile.beforeMore", { shown: profile.before.length, n: profile.before[0].all })}</p>}
              </Panel>
            )}
            <Panel title={t("clinic.profile.products")} className="px-2 pb-2">
              <Records
                columns={[{ label: t("clinic.profile.item") }, { label: t("common.quantity"), end: true }, { label: t("common.date") }, { label: t("clinic.profile.ticketId") }, { label: t("common.total"), end: true }]}
                empty={t("clinic.profile.noProducts")}
                rows={profile.bought.map((b) => ({
                  key: b.id, href: b.opens ? `/clinic/tickets/${b.ticketId}` : undefined,
                  cells: [lineName(t, b), <span key="q" className="tabular">{b.qty}</span>, <span key="d" className="tabular">{formatDate(b.closedAt!, locale)}</span>, <span key="n" className="tabular">{b.ticket}</span>, <span key="m" className="tabular">{formatMoney(b.qty * b.unitPrice - b.discount)}</span>],
                }))}
              />
            </Panel>
          </>
        )}
        {tab === "records" && health && (
          <TreatmentRecords clientId={id} records={health.records} visits={recordable} />
        )}
        {tab === "photos" && health && <Photos clientId={id} photos={health.photos} visits={recordable} />}
        {tab === "forms" && health && (
          <>
            <Panel title={t("clinic.profile.forms")} className="px-2 pb-2">
              <Records
                columns={[{ label: t("clinic.form.one") }, { label: t("clinic.profile.when") }, { label: t("clinic.book.with") }]}
                empty={t("clinic.form.noResponses")}
                rows={health.responses.map((r) => ({ key: r.id, href: `/clinic/forms/responses/${r.id}`, cells: [r.name, when(r.createdAt), r.by] }))}
              />
            </Panel>
            <Panel title={t("clinic.form.fillNew")} className="px-2 pb-2">
              <Records
                columns={[{ label: t("clinic.form.one") }, { label: "", end: true }]} empty={t("clinic.form.none")}
                rows={formChoices.map((f) => ({
                  key: f.id, href: `/clinic/forms/${f.id}/fill?client=${id}`,
                  cells: [f.name, sending.links && !locked ? <SendBy key="s" what={{ kind: "form", formId: f.id, clientId: id }} label={t("clinic.message.sendForm")} phone={client.phone} email={client.email} mail={sending.mail} className={link} /> : null],
                }))}
              />
            </Panel>
          </>
        )}
        {tab === "balance" && (
          <>
            {points && (points.enabled || points.entries.length > 0) && (
              <Panel title={t("clinic.nav.loyalty")} className="px-2 pb-2">
                <div className="px-3 text-sm"><span className="block text-xs text-muted">{t("clinic.profile.balanceShort")}</span><span className="tabular flex items-center gap-1">{t("clinic.loyalty.points", { n: points.balance })}{mayBalance && <PointsForm clientId={id} points={points.balance} />}</span></div>
                <Records
                  columns={ledger} empty={t("clinic.loyalty.noEntries")}
                  rows={running(points.entries, points.balance).map((e) => ({
                    key: e.id, cells: [ticketLink(e), when(e.createdAt), <span key="d" className="tabular">{e.delta > 0 ? "+" : ""}{e.delta}</span>, <span key="a" className="tabular">{e.after}</span>, e.by, [t(`clinic.pointsKind.${e.kind}`), e.referred, e.comment].filter(Boolean).join(" · ")],
                  }))}
                />
              </Panel>
            )}
            <Panel title={t("clinic.profile.balanceTitle")} className="px-2 pb-2">
              <div className="px-3 text-sm">
                <span className="block text-xs text-muted">{t(profile.balance < 0 ? "clinic.profile.owesTitle" : "clinic.profile.creditTitle")}</span>
                <span className={`tabular flex items-center gap-1 ${profile.balance < 0 ? "text-critical" : ""}`}>{formatMoney(Math.abs(profile.balance))}{mayBalance && <BalanceForm clientId={id} balance={profile.balance} />}</span>
                <span className="block text-xs text-muted">{t("clinic.profile.balanceHint")}</span>
              </div>
              <Records
                columns={ledger} empty={t("clinic.profile.noEntries")}
                rows={running(profile.entries, profile.balance).map((e) => ({
                  key: e.id, cells: [ticketLink(e), when(e.createdAt), <span key="d" className="tabular">{e.delta < 0 ? "−" : ""}{formatMoney(Math.abs(e.delta))}</span>, <span key="a" className="tabular">{formatMoney(e.after)}</span>, e.by, [t(`clinic.balanceKind.${e.kind}`), e.comment].filter(Boolean).join(" · ")],
                }))}
              />
            </Panel>
          </>
        )}
        {tab === "prepaids" && (
          <>
            <Panel title={t("clinic.profile.prepaids")}>
              <ul className="divide-y divide-rule">
                {profile.sessions.map((s) => <SessionRow key={s.itemId} session={s} mayCorrect={mayBalance} />)}
                {profile.sessions.length === 0 && <li className="p-6 text-center text-sm text-muted italic">{t("clinic.profile.noPrepaids")}</li>}
              </ul>
            </Panel>
            {profile.memberships.length > 0 && (
              <Panel title={t("clinic.nav.memberships")} className="px-2 pb-2">
                <Records
                  columns={[{ label: t("clinic.line.membership") }, { label: t("clinic.membership.paidTo") }, { label: t("common.status") }]} empty=""
                  rows={profile.memberships.map((m) => ({ key: m.id, href: `/clinic/memberships/${m.id}`, cells: [m.name, m.paidUntil && <span key="u" className="tabular">{formatDate(m.paidUntil, locale)}</span>, <StateTag key="s" state={m.state} label={t(`clinic.membership.state.${m.state}`)} />] }))}
                />
              </Panel>
            )}
          </>
        )}
        {tab === "messages" && (
          <Panel title={t("clinic.profile.messages")} className="px-2 pb-2" actions={can(session.grant, "clinic.marketing") && !locked && <AddReview client={{ id, name, phone: client.phone }} />}>
            <Records
              columns={[{ label: t("clinic.profile.when") }, { label: t("clinic.message.what") }, { label: t("clinic.message.how") }, { label: t("common.status") }]} empty={t("clinic.message.noneYet")}
              rows={written.map((m) => ({ key: m.id, cells: [when(m.sentAt ?? m.createdAt), <span key="w">{t(`clinic.message.kind.${m.kind}`)}{m.subject && <span className="block text-muted">{m.subject}</span>}</span>, t(`clinic.channel.${m.channel}`), t(`clinic.message.status.${m.status}`)] }))}
            />
          </Panel>
        )}
        {tab === "notes" && <Notes clientId={id} notes={profile.notes} />}
      </div>
    </>
  );
}
