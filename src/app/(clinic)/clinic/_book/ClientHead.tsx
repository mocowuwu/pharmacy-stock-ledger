"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import type { ClientSummary } from "@/lib/dal/clinic/book";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { whatsappLink } from "@/lib/clinic/phone";
import { clientPhotosAction } from "../actions";
import { Icon } from "../../_ui/icons";
import { Avatar } from "../../_ui/parts";
import type { BookRights } from "./shared";

type Photo = { id: string; kind: string; caption: string | null; createdAt: Date };

/** Who the visit is for, at the head of an appointment and of a checkout. */
export function ClientHead({ client, rights, phone, email, onContact, actions, reward, under }: {
  client: ClientSummary; rights: Pick<BookRights, "addClient" | "records">;
  phone?: string; email?: string; onContact?: (change: Partial<{ phone: string; email: string }>) => void;
  actions?: ReactNode;
  /** Beside the points, and under the contact details. */
  reward?: ReactNode; under?: ReactNode;
}) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [open, setOpen] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const popups = client.notes.filter((n) => n.popup);
  const visit = (v: ClientSummary["upcoming"][number]) => (
    <li key={v.id} className="flex flex-wrap justify-between gap-x-4 py-2">
      <span>{v.services}</span>
      <span className="tabular text-muted">{v.startsAt ? formatDateTime(v.startsAt, locale) : ""} · {t(`clinic.status.${v.status}`)}</span>
    </li>
  );
  const none = <p className="py-2 text-muted">{t("clinic.client.nothingHere")}</p>;
  const chips: Array<{ key: string; label: string; body: () => ReactNode; onOpen?: () => void }> = [
    {
      key: "notes", label: client.notes.length ? `${t("clinic.client.notes")} (${client.notes.length})` : t("clinic.client.notes"),
      body: () => (client.notes.length ? <ul className="divide-y divide-rule">{client.notes.map((n) => <li key={n.id} className="py-2 whitespace-pre-wrap">{n.body}</li>)}</ul> : none),
    },
    { key: "upcoming", label: t("clinic.client.upcoming"), body: () => (client.upcoming.length ? <ul className="divide-y divide-rule">{client.upcoming.map(visit)}</ul> : none) },
    { key: "recent", label: t("clinic.client.recentVisits"), body: () => (client.recent.length ? <ul className="divide-y divide-rule">{client.recent.map(visit)}</ul> : none) },
    ...(client.sessions.length ? [{
      key: "prepaid", label: t("clinic.client.prepaids"),
      body: () => <ul className="divide-y divide-rule">{client.sessions.map((s) => <li key={s.itemId} className="flex justify-between gap-4 py-2"><span>{s.serviceName}</span><span className="tabular text-muted">{t("clinic.checkout.left", { n: s.left })}</span></li>)}</ul>,
    }] : []),
    ...(rights.records ? [{
      key: "photos", label: t("clinic.client.photos"),
      onOpen: () => { if (!photos) void clientPhotosAction(client.id).then((r) => setPhotos(r.ok ? r.data : [])); },
      body: () => (photos == null ? <p className="py-2 text-muted">{t("common.loading")}</p> : photos.length === 0 ? none : (
        <ul className="flex flex-wrap gap-2 py-2">
          {photos.map((p) => (
            <li key={p.id}>
              <a href={`/clinic/photos/${p.id}`} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element -- served only to whoever may read records */}
                <img src={`/clinic/photos/${p.id}`} alt={p.caption ?? ""} className="h-20 w-20 rounded-sm border border-line object-cover" />
              </a>
              <span className="block text-xs text-muted">{formatDate(p.createdAt, locale)}</span>
            </li>
          ))}
        </ul>
      )),
    }] : []),
  ];
  const shown = chips.find((c) => c.key === open);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Avatar name={client.name} size="lg" />
        <div className="min-w-0 flex-1 basis-64">
          <p className="mb-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="text-lg leading-tight">{client.name}</span>
            {rights.addClient && <Link className="inline-flex items-center gap-1 text-sm text-accent hover:underline" target="_blank" href={`/clinic/clients/${client.id}`}>{t("clinic.client.viewProfile")} <Icon name="external" size={15} /></Link>}
            {actions}
          </p>
          <div className="flex max-w-72 flex-col gap-1.5">
            <span className="flex items-center gap-2 text-sm">
              <Icon name="phone" size={18} className="shrink-0" />
              {onContact ? <input type="tel" value={phone} aria-label={t("clinic.client.phone")} placeholder={t("clinic.client.phone")} onChange={(e) => onContact({ phone: e.target.value })} className={inputClass} /> : <span className="tabular">{client.phone ?? "–"}</span>}
              {client.phone && <a href={whatsappLink(client.phone, "")} target="_blank" rel="noreferrer" aria-label={t("clinic.ticket.whatsapp")} title={t("clinic.ticket.whatsapp")} className="flex h-11 w-8 shrink-0 items-center justify-center text-accent pointer-fine:h-6"><Icon name="chat" size={18} /></a>}
            </span>
            <span className="flex items-center gap-2 text-sm">
              <Icon name="mail" size={18} className="shrink-0" />
              {onContact ? <input type="email" value={email} aria-label={t("clinic.client.email")} placeholder={t("clinic.client.email")} onChange={(e) => onContact({ email: e.target.value })} className={inputClass} /> : <span className="min-w-0 truncate">{client.email ?? "–"}</span>}
            </span>
          </div>
          {under}
        </div>
        <dl className="flex flex-col gap-1.5 text-sm sm:border-l sm:border-line sm:py-2 sm:pl-5">
          {client.points != null && <div>{t("clinic.client.pointsLine", { n: client.points })} {reward}</div>}
          <div className={client.balance < 0 ? "text-critical" : ""}>
            {client.balance < 0 ? t("clinic.client.owes", { amount: formatMoney(-client.balance) }) : t("clinic.client.balanceLine", { amount: formatMoney(client.balance) })}
          </div>
          {client.membership && <div>{t("clinic.client.memberLine", { name: client.membership.name })}</div>}
        </dl>
      </div>
      {popups.map((n) => <p key={n.id} className="mt-3 flex gap-2 rounded-sm bg-warning-soft px-3 py-2 text-sm whitespace-pre-wrap text-warning-ink"><Icon name="note" size={18} className="shrink-0" /> {n.body}</p>)}
      <div className="mt-3 flex flex-wrap gap-2 sm:pl-[6.25rem]">
        {chips.map((c) => <Chip key={c.key} open={open === c.key} onToggle={() => { setOpen(open === c.key ? null : c.key); c.onOpen?.(); }}>{c.label}</Chip>)}
      </div>
      {shown && <div className="mt-2 max-h-60 overflow-y-auto rounded-sm border border-line px-3 text-sm sm:ml-[6.25rem]">{shown.body()}</div>}
    </div>
  );
}

export function Chip({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm pointer-fine:min-h-7 ${open ? "border-accent bg-accent-soft" : "border-line hover:border-field"}`}>
      {children} <Icon name="down" size={15} className={open ? "rotate-180" : ""} />
    </button>
  );
}
