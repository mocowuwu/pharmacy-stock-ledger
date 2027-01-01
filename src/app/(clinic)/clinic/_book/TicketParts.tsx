"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { formatDateTime } from "@/lib/format/date";
import { Icon } from "../../_ui/icons";
import { SendBy } from "../../_ui/SendBy";
import { plain } from "../../_ui/styles";
import type { TicketDetail } from "./shared";

export function TicketHistory({ log }: { log: TicketDetail["log"] }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  return (
    <ol className="flex flex-col gap-1.5 text-sm">
      {log.map((entry) => (
        <li key={entry.id} className="flex flex-wrap justify-between gap-x-4 border-b border-rule pb-1.5 last:border-0">
          <span>
            {t(`clinic.log.${entry.action}`)}
            {entry.detail?.formerNumber && <span className="tabular block text-muted">{t("clinic.log.formerNumber", { number: String(entry.detail.formerNumber) })}</span>}
          </span>
          <span className="tabular text-muted">{entry.by ?? t("clinic.ticket.byClient")} · {formatDateTime(entry.at, locale)}</span>
        </li>
      ))}
    </ol>
  );
}

/** Forms this visit needs: which are filled in, and a way to fill in or send the rest. */
export function TicketForms({ ticket }: { ticket: TicketDetail }) {
  const t = useTranslations();
  if (ticket.forms.length === 0 || !ticket.client) return null;
  const open = ticket.status === "scheduled" || ticket.status === "checked_in";
  return (
    <ul className="divide-y divide-rule rounded-sm border border-line">
      {ticket.forms.map((f) => (
        <li key={f.formId} className="flex flex-wrap items-center justify-between gap-x-2 px-3 text-sm">
          <span className="flex min-w-0 items-center gap-2 py-2">
            <Icon name="forms" size={18} className={`shrink-0 ${f.done ? "text-muted" : "text-critical"}`} />
            {f.name} <span className="text-muted">{t(f.done ? "clinic.form.done" : "clinic.form.missing")}</span>
          </span>
          {!f.done && open && (
            <span className="flex">
              {ticket.sending.links && <SendBy className={plain} what={{ kind: "form", formId: f.formId, clientId: ticket.client!.id, ticketId: ticket.id }} label={t("clinic.message.sendForm")} phone={ticket.client!.phone} email={ticket.client!.email} mail={ticket.sending.mail} />}
              <Link className={plain} href={`/clinic/forms/${f.formId}/fill?client=${ticket.client!.id}&ticket=${ticket.id}`}>{t("clinic.form.fill")}</Link>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
