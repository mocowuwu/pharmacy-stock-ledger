"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import type { ClientProfile } from "@/lib/dal/clinic/clients";
import { addNoteAction, addPhotoAction, addRecordAction, archiveClientAction, balanceAction, editNoteAction, editPointsAction, removeNoteAction, removePhotoAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, MoneyInput } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { danger, iconButton, neutral, primary, plain } from "../../../_ui/styles";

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
      <button type="button" className="inline-flex min-h-11 items-center text-accent hover:underline disabled:opacity-50 pointer-fine:min-h-8" disabled={busy} onClick={() => run(() => archiveClientAction(clientId, !archived))}>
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
  const [editing, setEditing] = useState<{ noteId: string; body: string; popup: boolean } | null>(null);
  return (
    <Panel>
      <div className="flex flex-col gap-2 border-b border-rule p-4 sm:p-5">
        <textarea rows={4} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} aria-label={t("clinic.note.write")} placeholder={t("clinic.note.write")} className={inputClass} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Check checked={popup} onChange={setPopup}>{t("clinic.note.popup")}</Check>
          <button type="button" className={primary} disabled={busy || !body.trim()} onClick={() => run(() => addNoteAction({ clientId, body, popup }), () => { setBody(""); setPopup(false); })}>{t("clinic.note.add")}</button>
        </div>
        <Refusal failure={failure} />
      </div>
      <ul className="divide-y divide-rule">
        {notes.map((n) => (
          <li key={n.id} className="flex items-start justify-between gap-2 px-4 py-3 text-sm">
            <span><span className="whitespace-pre-wrap">{n.body}</span><span className="tabular block text-xs text-muted">{n.by} · {formatDateTime(n.createdAt, locale)}{n.popup ? ` · ${t("clinic.note.isPopup")}` : ""}</span></span>
            <span className="flex shrink-0 items-center">
              <button type="button" className={plain} onClick={() => setEditing({ noteId: n.id, body: n.body, popup: n.popup })}>{t("common.edit")}</button>
              <button type="button" className={iconButton} disabled={busy} aria-label={t("clinic.note.remove")} onClick={() => run(() => removeNoteAction(n.id))}><Icon name="trash" size={18} /></button>
            </span>
          </li>
        ))}
        {notes.length === 0 && <li className="p-6 text-center text-muted">{t("clinic.note.none")}</li>}
      </ul>
      {editing && (
        <Dialog
          title={t("clinic.note.edit")} onClose={() => setEditing(null)}
          footer={<button type="button" className={primary} disabled={busy || !editing.body.trim()} onClick={() => run(() => editNoteAction(editing), () => setEditing(null))}>{t("common.save")}</button>}
        >
          <textarea rows={5} value={editing.body} maxLength={4000} aria-label={t("clinic.note.write")} onChange={(e) => setEditing({ ...editing, body: e.target.value })} className={inputClass} />
          <Check checked={editing.popup} onChange={(on) => setEditing({ ...editing, popup: on })}>{t("clinic.note.popup")}</Check>
          <Refusal failure={failure} />
        </Dialog>
      )}
    </Panel>
  );
}

const RECORD_FIELDS = ["complaint", "findings", "diagnosis", "treatment", "plan"] as const;

export function TreatmentRecords({ clientId, records, visits }: { clientId: string; records: Health["records"]; visits: Array<{ id: string; label: string; isToday: boolean }> }) {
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
    <Panel title={t("clinic.profile.records")} actions={<button type="button" className={primary} onClick={() => open()}><Icon name="plus" size={18} /> {t("clinic.record.new")}</button>}>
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
            <dl className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-[8rem_1fr]">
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
          footer={<button type="button" className={primary} disabled={busy || !form.treatment.trim()} onClick={() => run(() => addRecordAction({ ...form, clientId, amendsId: amends }), () => setForm(null))}>{t("common.save")}</button>}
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

export function Photos({ clientId, photos, visits }: { clientId: string; photos: Health["photos"]; visits: Array<{ id: string; label: string; isToday: boolean }> }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const { failure, busy, run } = useSave();
  const [kind, setKind] = useState<"before" | "after" | "other">("before");
  const [caption, setCaption] = useState("");
  // Today's visit is assumed; an older one is chosen by hand.
  const [ticketId, setTicketId] = useState(visits.find((v) => v.isToday)?.id ?? "");
  const labels = new Map(visits.map((v) => [v.id, v.label]));
  const [shown, setShown] = useState<Health["photos"][number] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const upload = (file: File) =>
    run(async () => {
      const data = new FormData();
      data.set("clientId", clientId); data.set("kind", kind); data.set("caption", caption); data.set("ticketId", ticketId); data.set("photo", await shrink(file), "photo.jpg");
      return addPhotoAction(data);
    }, () => setCaption(""));
  return (
    <Panel title={t("clinic.profile.photos")}>
      <div className="grid grid-cols-1 items-end gap-3 border-b border-rule p-4 sm:grid-cols-[8rem_1fr_1fr_auto]">
        <Field label={t("clinic.photo.kind")}>
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={inputClass}>{(["before", "after", "other"] as const).map((k) => <option key={k} value={k}>{t(`clinic.photo.${k}`)}</option>)}</select>
        </Field>
        <Field label={t("clinic.photo.caption")}><input value={caption} maxLength={200} onChange={(e) => setCaption(e.target.value)} className={inputClass} /></Field>
        <Field label={t("clinic.record.visit")}>
          <select value={ticketId} onChange={(e) => setTicketId(e.target.value)} className={inputClass}>
            <option value="">{t("clinic.record.noVisit")}</option>
            {visits.slice(0, 20).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </Field>
        <button type="button" className={primary} disabled={busy} onClick={() => input.current?.click()}><Icon name="camera" size={18} /> {busy ? t("common.loading") : t("clinic.photo.add")}</button>
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) upload(file); }} />
        <div className="sm:col-span-4"><Refusal failure={failure} /></div>
      </div>
      {photos.length === 0 && <p className="p-6 text-center text-muted">{t("clinic.photo.none")}</p>}
      <ul className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4">
        {photos.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => setShown(p)} className="block w-full overflow-hidden rounded border border-line text-left text-sm">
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
          <p className="mt-2 text-center text-sm text-muted">{[shown.caption, shown.ticketId ? labels.get(shown.ticketId) : null, shown.by].filter(Boolean).join(" · ")}</p>
        </Dialog>
      )}
    </Panel>
  );
}

/** A pencil beside a balance, and the small window it opens: add or take off, how much, and why. */
function Adjust({ title, now, options, amount, ready, comment, onComment, save, clear }: {
  title: string; now: string; options: ReactNode; amount: ReactNode; ready: boolean;
  comment: string; onComment: (v: string) => void; save: () => Promise<{ ok: true } | Failure>; clear: () => void;
}) {
  const t = useTranslations();
  const { failure, busy, run } = useSave();
  const [open, setOpen] = useState(false);
  const close = () => { setOpen(false); clear(); };
  return (
    <>
      <button type="button" className={`${iconButton} text-accent!`} aria-label={title} title={title} onClick={() => setOpen(true)}><Icon name="edit" size={18} /></button>
      {open && (
        <Dialog
          title={title} onClose={close}
          footer={
            <>
              <button type="button" className={neutral} onClick={close}>{t("common.cancel")}</button>
              <button type="button" className={primary} disabled={busy || !ready || !comment.trim()} onClick={() => run(save, close)}>{t("common.save")}</button>
            </>
          }
        >
          <p className="mb-2 flex justify-between gap-4 text-[0.9375rem] text-muted"><span>{t("clinic.balance.now")}</span><span className="tabular">{now}</span></p>
          <div className="grid grid-cols-2 gap-3 border-b border-rule pb-4">{options}{amount}</div>
          <div className="mt-4"><Field label={t("clinic.profile.comment")} required><input value={comment} maxLength={300} onChange={(e) => onComment(e.target.value)} className={inputClass} /></Field></div>
          <Refusal failure={failure} />
        </Dialog>
      )}
    </>
  );
}

export function BalanceForm({ clientId, balance }: { clientId: string; balance: number }) {
  const t = useTranslations();
  const [amount, setAmount] = useState<number | null>(null);
  const [sign, setSign] = useState<1 | -1>(1);
  const [comment, setComment] = useState("");
  return (
    <Adjust
      title={t("clinic.balance.edit")} now={formatMoney(balance)} comment={comment} onComment={setComment} ready={amount != null && amount > 0}
      clear={() => { setAmount(null); setComment(""); }} save={() => balanceAction({ clientId, delta: sign * amount!, comment })}
      options={<select value={sign} aria-label={t("clinic.balance.how")} onChange={(e) => setSign(e.target.value === "-1" ? -1 : 1)} className={inputClass}><option value="1">{t("clinic.balance.add")}</option><option value="-1">{t("clinic.balance.take")}</option></select>}
      amount={<MoneyInput value={amount} label={t("clinic.checkout.amount")} onChange={setAmount} />}
    />
  );
}

export function PointsForm({ clientId, points: now }: { clientId: string; points: number }) {
  const t = useTranslations();
  const [points, setPoints] = useState(0);
  const [sign, setSign] = useState<1 | -1>(1);
  const [comment, setComment] = useState("");
  return (
    <Adjust
      title={t("clinic.loyalty.adjust")} now={t("clinic.loyalty.points", { n: now })} comment={comment} onComment={setComment} ready={points > 0}
      clear={() => { setPoints(0); setComment(""); }} save={() => editPointsAction({ clientId, delta: sign * points, comment })}
      options={<select value={sign} aria-label={t("clinic.balance.how")} onChange={(e) => setSign(e.target.value === "-1" ? -1 : 1)} className={inputClass}><option value="1">{t("clinic.loyalty.give")}</option><option value="-1">{t("clinic.loyalty.takeAway")}</option></select>}
      amount={<input type="number" min={0} inputMode="numeric" value={points || ""} aria-label={t("clinic.loyalty.pointsLabel")} onChange={(e) => setPoints(Math.max(0, Math.min(1_000_000, Math.trunc(Number(e.target.value) || 0))))} className={`tabular text-right ${inputClass}`} />}
    />
  );
}
