"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import type { Blank } from "@/lib/clinic/words";
import { Icon } from "../../../_ui/icons";
import { MessageEditor, MessagePreview } from "../../../_ui/MessageEditor";
import { Dialog } from "../../../_ui/parts";
import { plain, primary } from "../../../_ui/styles";

type Own = { subject: string | null; body: string | null };
const square = "inline-flex h-11 w-11 items-center justify-center rounded border border-line text-muted hover:bg-accent-soft hover:text-accent pointer-fine:h-9 pointer-fine:w-9";

/** One message's words: a look at them, and a window to change them in. Null is the built-in text. */
export function Words({ label, words, usual, email, color, blanks, onChange }: {
  label: string; words: Own; usual: { subject: string; body: string }; email: boolean; color: string; blanks: Blank[]; onChange: (change: Own) => void;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState<"look" | "edit" | null>(null);
  const [draft, setDraft] = useState({ subject: "", body: "" });
  const now = { subject: words.subject ?? usual.subject, body: words.body ?? usual.body };
  const own = (text: string, base: string) => (text.trim() === "" || text === base ? null : text);
  const channel = email ? "email" : "whatsapp";
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span>{label}{(words.subject != null || words.body != null) && <span className="text-muted"> · {t("clinic.message.ownWords")}</span>}</span>
      <span className="flex gap-1.5">
        <button type="button" className={square} aria-label={`${t("clinic.message.preview")}: ${label}`} onClick={() => setOpen("look")}><Icon name="search" size={18} /></button>
        <button type="button" className={square} aria-label={`${t("common.edit")}: ${label}`} onClick={() => { setDraft(now); setOpen("edit"); }}><Icon name="edit" size={18} /></button>
      </span>
      {open === "look" && (
        <Dialog title={label} onClose={() => setOpen(null)}>
          {email && <p className="mb-3 text-sm"><span className="text-muted">{t("clinic.message.subject")}: </span>{now.subject}</p>}
          <MessagePreview body={now.body} channel={channel} color={color} />
        </Dialog>
      )}
      {open === "edit" && (
        <Dialog
          title={label} onClose={() => setOpen(null)}
          footer={
            <>
              <button type="button" className={`${plain} mr-auto`} onClick={() => setDraft(usual)}>{t("clinic.message.backToDefault")}</button>
              <button type="button" className={primary} onClick={() => { onChange({ subject: own(draft.subject, usual.subject), body: own(draft.body, usual.body) }); setOpen(null); }}>{t("clinic.message.useWords")}</button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {email && <label className="flex flex-col gap-1 text-xs text-muted">{t("clinic.message.subject")}<input value={draft.subject} maxLength={200} className={`text-foreground ${inputClass}`} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} /></label>}
            <MessageEditor value={draft.body} onChange={(body) => setDraft({ ...draft, body })} channel={channel} blanks={blanks} color={color} label={t("clinic.message.words")} />
          </div>
        </Dialog>
      )}
    </div>
  );
}
