"use client";

import { useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/components/ui";
import { formatDateTime } from "@/lib/format/date";
import type { ClientProfile } from "@/lib/dal/clinic/clients";
import { addNoteAction, addPhotoAction, addRecordAction, archiveClientAction, balanceAction, removeNoteAction, removePhotoAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, MoneyInput } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { danger, Dialog, iconButton, outline, Panel, pill, plain, Refusal } from "../../../_ui/parts";

type Health = NonNullable<ClientProfile["health"]>;

function useSave() {
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (action: () => Promise<{ ok: true } | Failure>, done?: () => void) =>
    start(async () => {
      const result = await action();
      if (!result.ok) return setFailure(result);
      setFailure(null);
      done?.();
    });
  return { failure, busy, run };
}

export function ArchiveClient({ clientId, archived }: { clientId: string; archived: boolean }) {
  const t = useTranslations();
  const { failure, busy, run } = useSave();
  return (
    <div>
      <button type="button" className={archived ? outline : plain} disabled={busy} onClick={() => run(() => archiveClientAction(clientId, !archived))}>
        {t(archived ? "clinic.client.restore" : "clinic.client.archive")}
      </button>
      <Refusal failure={failure} />
    </div>
  );
}

export function Notes({ clientId, notes }: { clientId: string; notes: ClientProfile["notes"] }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const { failure, busy, run } = useSave();
  const [body, setBody] = useState("");
  const [popup, setPopup] = useState(false);
  return (
    <Panel title={t("clinic.profile.notes")}>
      <div className="flex flex-col gap-2 border-b border-rule p-4">
        <textarea rows={2} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} aria-label={t("clinic.note.write")} placeholder={t("clinic.note.write")} className={inputClass} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Check checked={popup} onChange={setPopup}>{t("clinic.note.popup")}</Check>
          <button type="button" className={pill} disabled={busy || !body.trim()} onClick={() => run(() => addNoteAction({ clientId, body, popup }), () => { setBody(""); setPopup(false); })}>{t("clinic.note.add")}</button>
        </div>
        <Refusal failure={failure} />
      </div>
      <ul className="divide-y divide-rule">
        {notes.map((n) => (
          <li key={n.id} className="flex items-start justify-between gap-2 px-4 py-3 text-sm">
            <span><span className="whitespace-pre-wrap">{n.body}</span><span className="tabular block text-xs text-muted">{n.by} · {formatDateTime(n.createdAt, locale)}{n.popup ? ` · ${t("clinic.note.isPopup")}` : ""}</span></span>
            <button type="button" className={iconButton} disabled={busy} aria-label={t("clinic.note.remove")} onClick={() => run(() => removeNoteAction(n.id))}><Icon name="trash" size={18} /></button>
          </li>
        ))}
        {notes.length === 0 && <li className="p-6 text-center text-muted">{t("clinic.note.none")}</li>}
      </ul>
    </Panel>
  );
}

const RECORD_FIELDS = ["complaint", "findings", "diagnosis", "treatment", "plan"] as const;

export function Records({ clientId, records, visits }: { clientId: string; records: Health["records"]; visits: Array<{ id: string; label: string; isToday: boolean }> }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const { failure, busy, run } = useSave();
  // Only today's visit is assumed. An older one is chosen by hand: a wrong guess files the treatment under the wrong day.
  const empty = { complaint: "", findings: "", diagnosis: "", diagnosisCode: "", treatment: "", plan: "", ticketId: visits.find((v) => v.isToday)?.id ?? "" };
  const visitLabel = new Map(visits.map((v) => [v.id, v.label]));
  const [form, setForm] = useState<typeof empty | null>(null);
  const [amends, setAmends] = useState<string | null>(null);
  const open = (source?: Health["records"][number]) => {
    setAmends(source?.id ?? null);
    setForm(source ? { complaint: source.complaint ?? "", findings: source.findings ?? "", diagnosis: source.diagnosis ?? "", diagnosisCode: source.diagnosisCode ?? "", treatment: source.treatment, plan: source.plan ?? "", ticketId: source.ticketId ?? "" } : empty);
  };
  const replaced = new Set(records.map((r) => r.amendsId).filter(Boolean));
  return (
    <Panel title={t("clinic.profile.records")} actions={<button type="button" className={pill} onClick={() => open()}><Icon name="plus" size={18} /> {t("clinic.record.new")}</button>}>
      <p className="border-b border-rule px-4 py-2.5 text-sm text-muted">{t("clinic.record.hint")}</p>
      <ol className="divide-y divide-rule">
        {records.map((r) => (
          <li key={r.id} className={`px-4 py-3.5 text-sm ${replaced.has(r.id) ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="tabular font-medium">{formatDateTime(r.recordedAt, locale)} · {r.by}</span>
              {replaced.has(r.id) ? <span className="text-xs text-muted">{t("clinic.record.replaced")}</span> : <button type="button" className={plain} onClick={() => open(r)}>{t("clinic.record.correct")}</button>}
            </div>
            {r.amendsId && <p className="text-xs text-muted">{t("clinic.record.isCorrection")}</p>}
            {r.ticketId && visitLabel.has(r.ticketId) && <p className="tabular text-xs text-muted">{t("clinic.record.visit")}: {visitLabel.get(r.ticketId)}</p>}
            <dl className="mt-1 grid gap-x-4 gap-y-1.5 sm:grid-cols-[8rem_1fr]">
              {RECORD_FIELDS.filter((key) => r[key]).map((key) => (
                <div key={key} className="contents"><dt className="text-muted">{t(`clinic.record.${key}`)}</dt><dd className="whitespace-pre-wrap">{r[key]}{key === "diagnosis" && r.diagnosisCode ? ` (${r.diagnosisCode})` : ""}</dd></div>
              ))}
            </dl>
          </li>
        ))}
        {records.length === 0 && <li className="p-6 text-center text-muted">{t("clinic.record.none")}</li>}
      </ol>
      {form && (
        <Dialog
          wide title={t(amends ? "clinic.record.correct" : "clinic.record.new")} onClose={() => setForm(null)}
          footer={<button type="button" className={pill} disabled={busy || !form.treatment.trim()} onClick={() => run(() => addRecordAction({ ...form, clientId, amendsId: amends }), () => setForm(null))}>{t("common.save")}</button>}
        >
          <div className="flex flex-col gap-4">
            {visits.length > 0 && (
              <Field label={t("clinic.record.visit")}>
                <select value={form.ticketId} onChange={(e) => setForm({ ...form, ticketId: e.target.value })} className={inputClass}>
                  <option value="">{t("clinic.record.noVisit")}</option>
                  {visits.filter((v, i) => i < 20 || v.id === form.ticketId).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </select>
              </Field>
            )}
            {RECORD_FIELDS.map((key) => (
              <div key={key} className={key === "diagnosis" ? "grid gap-3 sm:grid-cols-[1fr_9rem]" : ""}>
                <Field label={t(`clinic.record.${key}`)} required={key === "treatment"}><textarea rows={2} maxLength={8000} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputClass} /></Field>
                {key === "diagnosis" && <Field label={t("clinic.record.icd")}><input value={form.diagnosisCode} maxLength={12} onChange={(e) => setForm({ ...form, diagnosisCode: e.target.value })} className={inputClass} /></Field>}
              </div>
            ))}
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </Panel>
  );
}

/** Shrinks a phone's 8 MB photo before it is sent and stored. */
async function shrink(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) return file;
  const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ?? file), "image/jpeg", 0.85));
}

export function Photos({ clientId, photos }: { clientId: string; photos: Health["photos"] }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const { failure, busy, run } = useSave();
  const [kind, setKind] = useState<"before" | "after" | "other">("before");
  const [caption, setCaption] = useState("");
  const [shown, setShown] = useState<Health["photos"][number] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const upload = (file: File) =>
    run(async () => {
      const data = new FormData();
      data.set("clientId", clientId); data.set("kind", kind); data.set("caption", caption); data.set("photo", await shrink(file), "photo.jpg");
      return addPhotoAction(data);
    }, () => setCaption(""));
  return (
    <Panel title={t("clinic.profile.photos")}>
      <div className="grid items-end gap-3 border-b border-rule p-4 sm:grid-cols-[10rem_1fr_auto]">
        <Field label={t("clinic.photo.kind")}>
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={inputClass}>{(["before", "after", "other"] as const).map((k) => <option key={k} value={k}>{t(`clinic.photo.${k}`)}</option>)}</select>
        </Field>
        <Field label={t("clinic.photo.caption")}><input value={caption} maxLength={200} onChange={(e) => setCaption(e.target.value)} className={inputClass} /></Field>
        <button type="button" className={pill} disabled={busy} onClick={() => input.current?.click()}><Icon name="camera" size={18} /> {busy ? t("common.loading") : t("clinic.photo.add")}</button>
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) upload(file); }} />
        <div className="sm:col-span-3"><Refusal failure={failure} /></div>
      </div>
      {photos.length === 0 && <p className="p-6 text-center text-muted">{t("clinic.photo.none")}</p>}
      <ul className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4">
        {photos.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => setShown(p)} className="block w-full overflow-hidden rounded-md border border-rule text-left text-sm">
              {/* A permission-checked route, so next/image has nothing it could optimise or may cache. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/clinic/photos/${p.id}`} alt={p.caption ?? t(`clinic.photo.${p.kind}`)} loading="lazy" className="aspect-square w-full object-cover" />
              <span className="block px-2.5 py-1.5"><span className="font-medium">{t(`clinic.photo.${p.kind}`)}</span><span className="tabular block text-xs text-muted">{formatDateTime(p.createdAt, locale)}</span></span>
            </button>
          </li>
        ))}
      </ul>
      {shown && (
        <Dialog
          wide title={t(`clinic.photo.${shown.kind}`)} onClose={() => setShown(null)}
          footer={<button type="button" className={danger} disabled={busy} onClick={() => run(() => removePhotoAction(shown.id), () => setShown(null))}>{t("clinic.photo.remove")}</button>}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/clinic/photos/${shown.id}`} alt={shown.caption ?? t(`clinic.photo.${shown.kind}`)} className="mx-auto max-h-[70dvh]" />
          <p className="mt-2 text-center text-sm text-muted">{[shown.caption, shown.by].filter(Boolean).join(" · ")}</p>
        </Dialog>
      )}
    </Panel>
  );
}

export function BalanceForm({ clientId }: { clientId: string }) {
  const t = useTranslations();
  const { failure, busy, run } = useSave();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState<number | null>(null);
  const [sign, setSign] = useState<1 | -1>(1);
  const [comment, setComment] = useState("");
  if (!open) return <button type="button" className={`${plain} mt-2 -ml-3`} onClick={() => setOpen(true)}>{t("clinic.balance.adjust")}</button>;
  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-rule pt-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t("clinic.balance.how")}><select value={sign} onChange={(e) => setSign(e.target.value === "-1" ? -1 : 1)} className={inputClass}><option value="1">{t("clinic.balance.add")}</option><option value="-1">{t("clinic.balance.take")}</option></select></Field>
        <Field label={t("clinic.checkout.amount")}><MoneyInput value={amount} label={t("clinic.checkout.amount")} onChange={setAmount} /></Field>
        <Field label={t("common.reason")} required><input value={comment} maxLength={300} onChange={(e) => setComment(e.target.value)} className={inputClass} /></Field>
      </div>
      <Refusal failure={failure} />
      <div className="flex justify-end gap-2">
        <button type="button" className={plain} onClick={() => setOpen(false)}>{t("common.cancel")}</button>
        <button type="button" className={pill} disabled={busy || !amount || !comment.trim()} onClick={() => run(() => balanceAction({ clientId, delta: sign * amount!, comment }), () => { setOpen(false); setAmount(null); setComment(""); })}>{t("common.save")}</button>
      </div>
    </div>
  );
}
