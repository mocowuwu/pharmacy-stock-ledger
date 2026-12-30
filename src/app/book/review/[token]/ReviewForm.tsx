"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { Failure } from "@/app/(clinic)/clinic/result";
import { Check } from "@/app/(clinic)/_ui/fields";
import { Refusal } from "@/app/(clinic)/_ui/parts";
import { primary } from "../../_ui/look";
import { StarPicker } from "@/app/(clinic)/_ui/StarPicker";
import { reviewAction, wentToGoogleAction } from "../../actions";

export function ReviewForm({ token, name, brand, visit }: { token: string; name: string; brand: string; visit: string }) {
  const t = useTranslations();
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [mayShow, setMayShow] = useState(false);
  const [sent, setSent] = useState<{ google: string | null } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  if (sent) {
    return (
      <div className="m-auto max-w-md pb-24 text-center" role="status">
        <h1 className="text-2xl font-semibold">{t("clinic.review.thanks", { name })}</h1>
        {sent.google && (
          <>
            <p className="mt-2 mb-4 text-muted">{t("clinic.review.googleAsk")}</p>
            <a href={sent.google} target="_blank" rel="noreferrer" className={primary} onClick={() => void wentToGoogleAction(token)}>{t("clinic.review.openGoogle")}</a>
          </>
        )}
      </div>
    );
  }
  return (
    <form className="flex flex-col gap-4 pb-10" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await reviewAction(token, { stars, comment: comment || null, mayShow }); if (r.ok) setSent(r.data); else setFailure(r); }); }}>
      <div><h1 className="text-2xl font-semibold text-balance">{t("clinic.review.askClient", { clinic: brand })}</h1>{visit && <p className="mt-1 text-muted">{visit}</p>}</div>
      <StarPicker value={stars} onChange={setStars} />
      <Field label={t("clinic.review.tell")}><textarea rows={5} value={comment} maxLength={2000} onChange={(e) => setComment(e.target.value)} className={inputClass} /></Field>
      {comment.trim() !== "" && <Check checked={mayShow} onChange={setMayShow}>{t("clinic.review.mayShow", { name })}</Check>}
      <Refusal failure={failure} />
      <button className={`${primary} min-h-12`} disabled={busy || stars === 0}>{t("clinic.review.send")}</button>
    </form>
  );
}
