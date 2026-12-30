"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { replyReviewAction, showReviewAction, writeReviewAction } from "../actions";
import type { Failure } from "../result";
import { ClientPicker, type PickedClient } from "../../_ui/ClientPicker";
import { Check } from "../../_ui/fields";
import { Dialog, Refusal } from "../../_ui/parts";
import { Icon } from "../../_ui/icons";
import { create, neutral, outline, plain, primary } from "../../_ui/styles";
import { StarPicker } from "../../_ui/StarPicker";

/** What a client said at the desk. */
export function AddReview({ client = null, ticketId = null }: { client?: PickedClient | null; ticketId?: string | null }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState(client);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [mayShow, setMayShow] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  if (!open) return <button type="button" className={client ? outline : create} onClick={() => setOpen(true)}>{!client && <Icon name="plus" size={18} />} {t("clinic.review.add")}</button>;
  return (
    <Dialog
      title={t("clinic.review.add")} onClose={() => setOpen(false)}
      footer={<button type="button" className={primary} disabled={busy || !who || stars === 0} onClick={() => start(async () => { const r = await writeReviewAction({ clientId: who!.id, ticketId, stars, comment, mayShow }); if (!r.ok) return setFailure(r); setOpen(false); setStars(0); setComment(""); setMayShow(false); })}>{t("common.save")}</button>}
    >
      <div className="flex flex-col gap-4">
        {!client && <ClientPicker value={who} onChange={setWho} canAdd={false} />}
        <StarPicker value={stars} onChange={setStars} />
        <Field label={t("clinic.review.comment")}><textarea rows={4} maxLength={2000} value={comment} className={`${inputClass} py-2`} onChange={(e) => setComment(e.target.value)} /></Field>
        <Check checked={mayShow} onChange={setMayShow}>{t("clinic.review.saidMayShow")}</Check>
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}

export function ReplyForm({ reviewId, mailed }: { reviewId: string; mailed: boolean }) {
  const t = useTranslations();
  const [reply, setReply] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  if (reply == null) return <button type="button" className={`${plain} -ml-2 self-start`} onClick={() => setReply("")}>{t("clinic.review.reply")}</button>;
  return (
    <div className="flex flex-col gap-2">
      <Field label={t("clinic.review.reply")} hint={t(mailed ? "clinic.review.replyMailed" : "clinic.review.replyKept")}><textarea rows={3} maxLength={2000} value={reply} className={`${inputClass} py-2`} onChange={(e) => setReply(e.target.value)} /></Field>
      <Refusal failure={failure} />
      <span className="flex justify-end gap-2.5">
        <button type="button" className={neutral} onClick={() => setReply(null)}>{t("common.cancel")}</button>
        <button type="button" className={primary} disabled={busy || !reply.trim()} onClick={() => start(async () => { const r = await replyReviewAction({ reviewId, reply }); setFailure(r.ok ? null : r); })}>{t(mailed ? "clinic.message.send" : "common.save")}</button>
      </span>
    </div>
  );
}

/** On the website or off it; offered only where the client said it may be shown. */
export function ShowReview({ reviewId, shown }: { reviewId: string; shown: boolean }) {
  const t = useTranslations();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button type="button" className={plain} disabled={busy} onClick={() => start(async () => { const r = await showReviewAction(reviewId, !shown); setFailure(r.ok ? null : r); })}>{t(shown ? "clinic.review.hide" : "clinic.review.putOnSite")}</button>
      <Refusal failure={failure} />
    </span>
  );
}
