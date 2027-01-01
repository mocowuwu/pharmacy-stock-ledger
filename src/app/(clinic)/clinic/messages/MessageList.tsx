"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toPlain } from "@/lib/clinic/words";
import type { MessageRow, MessageView } from "@/lib/dal/clinic/messages";
import { formatDateTime } from "@/lib/format/date";
import { openMessageAction, retryMessageAction, skipMessageAction } from "../actions";
import type { Failure } from "../result";
import { Records } from "../../_ui/lists";
import { Dialog, Refusal } from "../../_ui/parts";
import { outline, plain, primary } from "../../_ui/styles";

/** Opens the chat a click asked for. The window opens first: a browser blocks one that comes after waiting. */
export async function openChat(run: () => Promise<{ ok: true; data: string | { url: string | null } } | Failure>): Promise<Failure | null> {
  const chat = window.open("about:blank", "_blank");
  const result = await run();
  const url = result.ok ? (typeof result.data === "string" ? result.data : result.data.url) : null;
  if (url && chat) chat.location.href = url;
  else chat?.close();
  if (url && !chat) window.location.href = url;
  return result.ok ? null : result;
}

/** The messages in one tab. A row opens what it says; the button at its end sends it. */
export function MessageList({ rows, view, now }: { rows: MessageRow[]; view: MessageView; now: string }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<{ row: MessageRow; at: { x: number; y: number } } | null>(null);
  const [busy, start] = useTransition();
  const act = (run: () => Promise<Failure | null>) => start(async () => { const refused = await run(); setFailure(refused); if (!refused) setOpen(null); });
  const plainly = (run: () => Promise<{ ok: true } | Failure>) => act(async () => { const r = await run(); return r.ok ? null : r; });
  const why = (m: MessageRow) => (m.status === "skipped" && t.has(`clinic.message.skipped.${m.error}`) ? t(`clinic.message.skipped.${m.error}`) : m.error);
  const due = (m: MessageRow) => new Date(m.dueAt) <= new Date(now);
  const send = (m: MessageRow, look: string) => (
    <>
      {view === "waiting" && m.channel === "whatsapp" && <button type="button" className={look} disabled={busy} onClick={() => act(() => openChat(() => openMessageAction(m.id)))}>{t("clinic.message.send")}</button>}
      {m.status === "failed" && <button type="button" className={outline} disabled={busy} onClick={() => plainly(() => retryMessageAction(m.id))}>{t("clinic.message.retry")}</button>}
    </>
  );
  return (
    <>
      {failure && !open && <div className="px-4 pt-3 sm:px-0"><Refusal failure={failure} /></div>}
      <Records
        columns={[
          { label: t("clinic.message.to") }, { label: t("clinic.message.about") }, { label: t("clinic.campaign.channel") }, { label: t("clinic.message.address") },
          { label: t(view === "waiting" ? "clinic.message.goesOut" : view === "sent" ? "clinic.message.wentOut" : "clinic.message.why") }, { label: "", end: true },
        ]}
        rows={rows.map((m) => ({
          key: m.id, onOpen: (at) => { setFailure(null); setOpen({ row: m, at }); },
          cells: [
            m.client ?? m.employee ?? m.recipient, t(`clinic.message.kind.${m.kind}`), t(`clinic.channel.${m.channel}`), <span key="r" className="tabular break-all">{m.recipient}</span>,
            view === "problems" ? why(m) : view === "sent" ? <span key="s">{m.sentAt && <span className="tabular">{formatDateTime(m.sentAt, locale)}</span>}{m.by && <span className="text-muted"> · {m.by}</span>}</span>
              : due(m) ? t("clinic.message.dueNow") : <span key="d" className="tabular">{formatDateTime(m.dueAt, locale)}</span>,
            <span key="a" className="flex justify-end gap-1">{send(m, due(m) ? primary : outline)}</span>,
          ],
        }))}
        empty={t(`clinic.message.empty.${view}`)}
      />
      {open && (
        <Dialog
          title={t(`clinic.message.kind.${open.row.kind}`)} at={open.at} onClose={() => setOpen(null)}
          footer={(view === "waiting" || open.row.status === "failed") && (
            <>
              {view === "waiting" && <button type="button" className={`${plain} mr-auto`} disabled={busy} onClick={() => plainly(() => skipMessageAction(open.row.id))}>{t("clinic.message.skip")}</button>}
              {send(open.row, primary)}
            </>
          )}
        >
          <div className="flex flex-col gap-2 text-sm">
            <p>{open.row.client && open.row.clientId ? <Link href={`/clinic/clients/${open.row.clientId}`} className="text-accent hover:underline">{open.row.client}</Link> : open.row.employee} <span className="tabular break-all text-muted">{open.row.recipient}</span></p>
            {open.row.startsAt && <p className="tabular text-muted">{t("clinic.message.forVisit", { when: formatDateTime(open.row.startsAt, locale) })}</p>}
            {view === "problems" && <p className="text-critical">{why(open.row)}</p>}
            {open.row.subject && <p className="font-medium">{open.row.subject}</p>}
            <p className="max-h-80 overflow-y-auto rounded-sm bg-surface-2 px-3 py-2 whitespace-pre-wrap">{toPlain(open.row.body.replace(/\{link:[^}]+\}/gu, t("clinic.message.linkHere")), "text")}</p>
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
