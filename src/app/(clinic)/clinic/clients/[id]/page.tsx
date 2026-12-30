import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Alert } from "@/components/ui";
import { localDay } from "@/lib/attendance/schedule";
import { can } from "@/lib/auth/permissions";
import { ClinicError } from "@/lib/dal/clinic/book";
import { listForms } from "@/lib/dal/clinic/catalogue";
import { readClient } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate, formatDateTime, pharmacyTimezone, today as todayIn } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { whatsappLink } from "@/lib/clinic/phone";
import { Icon } from "../../../_ui/icons";
import { Avatar, outline, Panel, pill, plain, StatusTag } from "../../../_ui/parts";
import { ArchiveClient, BalanceForm, Notes, Photos, Records } from "./Tabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.clients") };
}

const TABS = ["overview", "history", "records", "photos", "forms", "balance", "prepaids", "notes"] as const;
type Tab = (typeof TABS)[number];
const HEALTH: readonly Tab[] = ["records", "photos", "forms"];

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
  const tabs = TABS.filter((tab) => health || !HEALTH.includes(tab));
  const tab: Tab = tabs.find((x) => x === query.tab) ?? "overview";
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
  const formChoices = tab === "forms" ? await listForms() : [];

  const visit = (v: (typeof profile.visits)[number]) => (
    <li key={v.id}>
      <Link href={`/clinic/tickets/${v.id}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 text-sm hover:bg-accent-soft">
        <span className="min-w-0">
          <span className="tabular block font-medium">{formatDateTime(v.startsAt ?? v.createdAt, locale)}</span>
          <span className="block truncate text-muted">{v.services ?? v.number}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">{v.total != null && <span className="tabular">{formatMoney(v.total)}</span>}<StatusTag status={v.status} /></span>
      </Link>
    </li>
  );
  const facts: Array<[string, string | null]> = [
    ["phone", client.phone], ["email", client.email], ["birthday", client.birthday ? formatDate(client.birthday, locale) : null],
    ["address", [client.address, client.city].filter(Boolean).join(", ") || null], ["category", client.category], ["heardFrom", client.heardFrom],
    ["referredBy", profile.referrer?.name ?? null], ["remindBy", t(`clinic.channel.${client.remindBy}`)],
    ["promo", t(client.promoOptIn ? "common.yes" : "common.no")],
  ];

  return (
    <>
      <div className="border-b border-rule bg-surface">
        <div className="mx-auto w-full max-w-6xl px-3 pt-4 sm:px-5">
          <div className="flex flex-wrap items-center gap-3">
            <Avatar name={name} size="lg" />
            <div className="min-w-0 flex-1 basis-48">
              <h1 className="text-xl font-semibold">{name}</h1>
              <p className="tabular text-sm text-muted">{[client.clientNumber, client.phone].filter(Boolean).join(" · ")}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {client.phone && <a className={plain} href={whatsappLink(client.phone, "")} target="_blank" rel="noreferrer"><Icon name="chat" size={18} /> WhatsApp</a>}
              <Link className={outline} href={`/clinic/clients/${id}/edit`}>{t("common.edit")}</Link>
              {!locked && can(session.grant, "clinic.book") && <Link className={pill} href={`/clinic?book=${id}`}>{t("clinic.client.book")}</Link>}
            </div>
          </div>
          <nav className="-mx-3 mt-3 flex overflow-x-auto px-1 sm:mx-0 sm:px-0">
            {tabs.map((x) => (
              <Link
                key={x} href={`/clinic/clients/${id}?tab=${x}`} aria-current={x === tab ? "page" : undefined}
                className={`flex min-h-12 items-center border-b-2 px-3.5 text-sm whitespace-nowrap ${x === tab ? "border-accent font-semibold text-accent" : "border-transparent text-muted hover:text-foreground"}`}
              >
                {t(`clinic.profile.${x}`)}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-3 sm:p-5">
        {client.mergedInto && <Alert tone="warning">{t("clinic.client.mergedNote")} <Link className="font-semibold underline" href={`/clinic/clients/${client.mergedInto}`}>{t("clinic.client.viewProfile")}</Link></Alert>}
        {client.archivedAt && !client.mergedInto && <Alert tone="notice">{t("clinic.client.archivedNote")}</Alert>}
        {profile.notes.filter((n) => n.popup).map((n) => (
          <p key={n.id} className="flex gap-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm whitespace-pre-wrap text-warning-ink"><Icon name="note" size={18} /> {n.body}</p>
        ))}

        {tab === "overview" && (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {([["visits", String(stats.visits)], ["spent", formatMoney(stats.spent)], ["balance", formatMoney(profile.balance)], ["noShows", String(stats.noShows)], ["lastSeen", stats.last ? formatDate(new Date(stats.last), locale) : "–"]] as const).map(([key, value]) => (
                <Panel key={key} className="p-3.5">
                  <dt className="text-xs text-muted">{t(`clinic.profile.stat.${key}`)}</dt>
                  <dd className={`tabular text-lg font-semibold ${key === "balance" && profile.balance < 0 ? "text-critical" : ""}`}>{value}</dd>
                </Panel>
              ))}
            </dl>
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <Panel title={t("clinic.profile.upcoming")}>
                {upcoming.length ? <ul className="divide-y divide-rule">{upcoming.slice(0, 5).map(visit)}</ul> : <p className="p-4 text-sm text-muted">{t("clinic.profile.noUpcoming")}</p>}
              </Panel>
              <Panel title={t("clinic.profile.personal")}>
                <dl className="divide-y divide-rule text-sm">
                  {facts.filter(([, value]) => value).map(([key, value]) => (
                    <div key={key} className="flex justify-between gap-4 px-4 py-2.5"><dt className="text-muted">{t(`clinic.client.${key}`)}</dt><dd className="text-right">{value}</dd></div>
                  ))}
                </dl>
              </Panel>
            </div>
            {!client.mergedInto && <ArchiveClient clientId={id} archived={client.archivedAt != null} />}
          </>
        )}
        {tab === "history" && (
          <Panel title={t("clinic.profile.history")}>
            {profile.visits.length ? <ul className="divide-y divide-rule">{profile.visits.map(visit)}</ul> : <p className="p-6 text-center text-muted">{t("clinic.profile.noVisits")}</p>}
          </Panel>
        )}
        {tab === "records" && health && (
          <Records clientId={id} records={health.records} visits={recordable} />
        )}
        {tab === "photos" && health && <Photos clientId={id} photos={health.photos} />}
        {tab === "forms" && health && (
          <Panel title={t("clinic.profile.forms")}>
            <div className="flex flex-wrap items-center gap-1 border-b border-rule p-3 text-sm">
              <span className="px-1 text-muted">{t("clinic.form.fillNew")}</span>
              {formChoices.map((f) => <Link key={f.id} className={plain} href={`/clinic/forms/${f.id}/fill?client=${id}`}>{f.name}</Link>)}
              {formChoices.length === 0 && <span className="text-muted">{t("clinic.form.none")}</span>}
            </div>
            <ul className="divide-y divide-rule">
              {health.responses.map((r) => (
                <li key={r.id}><Link href={`/clinic/forms/responses/${r.id}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 text-sm hover:bg-accent-soft"><span className="font-medium">{r.name}</span><span className="tabular text-muted">{formatDateTime(r.createdAt, locale)} · {r.by}</span></Link></li>
              ))}
              {health.responses.length === 0 && <li className="p-6 text-center text-muted">{t("clinic.form.noResponses")}</li>}
            </ul>
          </Panel>
        )}
        {tab === "balance" && (
          <>
            <Panel className="p-4">
              <p className="text-sm text-muted">{t(profile.balance < 0 ? "clinic.profile.owesTitle" : "clinic.profile.creditTitle")}</p>
              <p className={`tabular text-2xl font-semibold ${profile.balance < 0 ? "text-critical" : ""}`}>{formatMoney(Math.abs(profile.balance))}</p>
              <p className="mt-1 text-sm text-muted">{t("clinic.profile.balanceHint")}</p>
              {can(session.grant, "clinic.balance") && <BalanceForm clientId={id} />}
            </Panel>
            <Panel title={t("clinic.profile.balanceLog")}>
              <ul className="divide-y divide-rule">
                {profile.entries.map((e) => (
                  <li key={e.id} className="flex justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-0">{t(`clinic.balanceKind.${e.kind}`)}{e.ticketId && <Link className="ml-2 text-accent hover:underline" href={`/clinic/tickets/${e.ticketId}`}>{e.ticket}</Link>}<span className="tabular block text-xs text-muted">{formatDateTime(e.createdAt, locale)} · {e.by}{e.comment ? ` · ${e.comment}` : ""}</span></span>
                    <span className={`tabular shrink-0 font-medium ${e.delta < 0 ? "text-critical" : ""}`}>{e.delta < 0 ? "−" : "+"}{formatMoney(Math.abs(e.delta))}</span>
                  </li>
                ))}
                {profile.entries.length === 0 && <li className="p-6 text-center text-muted">{t("clinic.profile.noEntries")}</li>}
              </ul>
            </Panel>
          </>
        )}
        {tab === "prepaids" && (
          <Panel title={t("clinic.profile.prepaids")}>
            <ul className="divide-y divide-rule">
              {profile.sessions.map((s) => (
                <li key={s.itemId} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span><span className="font-medium">{s.serviceName}</span><span className="block text-muted">{s.packageName} · {formatDate(s.boughtAt, locale)}</span></span>
                  <span className={`tabular shrink-0 font-semibold ${s.left === 0 ? "text-faint" : ""}`}>{t("clinic.profile.left", { left: s.left, qty: s.qty })}</span>
                </li>
              ))}
              {profile.sessions.length === 0 && <li className="p-6 text-center text-muted">{t("clinic.profile.noPrepaids")}</li>}
            </ul>
          </Panel>
        )}
        {tab === "notes" && <Notes clientId={id} notes={profile.notes} />}
      </div>
    </>
  );
}
