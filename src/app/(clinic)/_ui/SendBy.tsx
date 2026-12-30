"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { MessageChannel } from "@/lib/clinic/enums";
import { askReviewAction, inviteClientAction, sendFormAction, sendReceiptAction } from "../clinic/actions";
import { openChat } from "../clinic/messages/MessageList";
import type { Failure } from "../clinic/result";
import { Radios } from "./fields";
import { Dialog, Refusal } from "./parts";
import { outline, primary } from "./styles";
import { Icon } from "./icons";

export type SendWhat =
  | { kind: "receipt"; ticketId: string }
  | { kind: "review"; ticketId: string }
  | { kind: "form"; formId: string; clientId: string; ticketId?: string | null }
  | { kind: "invite"; clientId: string };

/** One thing, sent the way somebody picks, to the client's own address or another. */
export function SendBy({ what, label, phone, email, mail, className = outline }: {
  what: SendWhat; label: string; phone: string | null; email: string | null; mail: boolean; className?: string;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<MessageChannel>(phone || !mail ? "whatsapp" : "email");
  const [to, setTo] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "sent">("idle");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  // A review and an invitation belong to the client; a receipt or a form may go to someone else's phone.
  const elsewhere = what.kind === "receipt" || what.kind === "form";
  const run = () => {
    const extra = { channel, to: elsewhere ? to : undefined };
    if (what.kind === "receipt") return sendReceiptAction({ ticketId: what.ticketId, ...extra });
    if (what.kind === "form") return sendFormAction({ formId: what.formId, clientId: what.clientId, ticketId: what.ticketId, ...extra });
    if (what.kind === "review") return askReviewAction({ ticketId: what.ticketId, channel });
    return inviteClientAction({ clientId: what.clientId, channel });
  };
  const own = channel === "email" ? email : phone;
  return (
    <>
      <button type="button" className={className} onClick={() => { setOpen(true); setState("idle"); setFailure(null); }}><Icon name="messages" size={18} /> {label}</button>
      {open && (
        <Dialog
          title={label} onClose={() => setOpen(false)}
          footer={
            state === "sent" ? <button type="button" className={primary} onClick={() => setOpen(false)}>{t("clinic.done")}</button> : (
              <button
                type="button" className={primary} disabled={busy || !(to ?? own)?.trim()}
                onClick={() => start(async () => {
                  const refused = channel === "whatsapp" ? await openChat(run) : await run().then((r) => (r.ok ? null : r));
                  setFailure(refused);
                  if (!refused) setState("sent");
                })}
              >
                {t(channel === "whatsapp" ? "clinic.message.openWhatsapp" : "clinic.message.send")}
              </button>
            )
          }
        >
          {state === "sent" ? <p role="status">{t(channel === "whatsapp" ? "clinic.message.chatOpened" : "clinic.message.emailSent")}</p> : (
            <div className="flex flex-col gap-3">
              <Radios
                inline label={t("clinic.campaign.channel")} value={channel} onChange={(c) => { setChannel(c); setTo(null); }}
                options={(mail ? (["whatsapp", "email"] as const) : (["whatsapp"] as const)).map((c) => ({ value: c, label: t(`clinic.channel.${c}`) }))}
              />
              {!mail && <p className="text-sm text-muted">{t("clinic.message.mailOff")}</p>}
              {elsewhere ? (
                <Field label={t(channel === "email" ? "clinic.client.email" : "clinic.client.phone")}><input type={channel === "email" ? "email" : "tel"} value={to ?? own ?? ""} className={inputClass} onChange={(e) => setTo(e.target.value)} /></Field>
              ) : <p className="tabular text-sm">{own ?? t("clinic.client.noContact")}</p>}
              <Refusal failure={failure} />
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
