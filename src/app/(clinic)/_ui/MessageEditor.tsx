"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { toHtml, toPlain, type Blank } from "@/lib/clinic/words";

/**
 * Writing a message: the words, what can be filled in, and what the client
 * will see beside it. The preview is made by the same code that makes the
 * message, so it cannot promise anything the message does not do.
 */
export function MessageEditor({ value, onChange, channel, blanks, color, pictures = [], label, rows = 9 }: {
  value: string; onChange: (value: string) => void; channel: "email" | "whatsapp"; blanks: readonly Blank[]; color: string;
  pictures?: Array<{ id: string; caption: string | null }>; label: string; rows?: number;
}) {
  const t = useTranslations();
  const area = useRef<HTMLTextAreaElement>(null);
  const insert = (before: string, after = "") => {
    const el = area.current;
    const [from, to] = el ? [el.selectionStart, el.selectionEnd] : [value.length, value.length];
    onChange(value.slice(0, from) + before + value.slice(from, to) + after + value.slice(to));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(from + before.length, to + before.length);
    });
  };
  const tool = (name: string, before: string, after = "") => (
    <button key={name} type="button" className={chip} onClick={() => insert(before, after)}>{name}</button>
  );
  return (
    <div className="flex flex-col gap-3">
      <Field label={label}><textarea ref={area} rows={rows} value={value} maxLength={10_000} onChange={(e) => onChange(e.target.value)} className={`${inputClass} py-2 leading-relaxed`} /></Field>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("clinic.message.insert")}>
        {blanks.map((b) => tool(t(`clinic.message.blank.${b}`), b === "link" && channel === "email" ? `[${t("clinic.message.buttonWords")}]({link})` : `{${b}}`))}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("clinic.message.format")}>
        {tool(t("clinic.message.bold"), "**", "**")}
        {channel === "email" && tool(t("clinic.message.heading"), "\n# ")}
        {tool(t("clinic.message.list"), "\n- ")}
        {channel === "email" && tool(t("clinic.message.button"), "\n[", "](https://)")}
        {channel === "email" && pictures.map((p, i) => tool(p.caption || t("clinic.message.picture", { n: i + 1 }), `\n![${p.caption ?? ""}](image:${p.id})\n`))}
      </div>
      <MessagePreview body={value} channel={channel} color={color} />
    </div>
  );
}
const chip = "min-h-11 rounded-full border border-rule bg-surface px-3.5 text-sm hover:border-accent hover:text-accent sm:min-h-8 sm:px-3 sm:text-xs";

/** `body` still has its blanks; they are shown as words in brackets. */
export function MessagePreview({ body, channel, color }: { body: string; channel: "email" | "whatsapp"; color: string }) {
  const t = useTranslations();
  const shown = body.replace(/\{(\w+)\}/gu, (all, key: string) => (t.has(`clinic.message.sample.${key}`) ? t(`clinic.message.sample.${key}`) : all));
  return (
    <figure>
      <figcaption className="mb-1.5 text-sm text-muted">{t("clinic.message.preview")}</figcaption>
      {channel === "email" ? (
        // The frame has no scripts, no origin and nowhere to go: it is only a picture of the message.
        <iframe
          title={t("clinic.message.preview")} sandbox="" className="h-72 w-full rounded border border-line bg-white"
          srcDoc={`<!doctype html><meta charset="utf-8"><body style="margin:0;padding:20px">${toHtml(shown, { color, image: (id) => `/book/image/${id}` })}</body>`}
        />
      ) : (
        <p className="rounded border border-line bg-surface-2 px-3.5 py-2.5 text-sm whitespace-pre-wrap">{toPlain(shown, "whatsapp") || "…"}</p>
      )}
    </figure>
  );
}
