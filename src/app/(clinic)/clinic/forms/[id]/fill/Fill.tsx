"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { unanswered } from "@/lib/clinic/forms";
import type { FormField } from "@/lib/clinic/enums";
import { submitFormAction } from "../../../actions";
import type { Failure } from "../../../result";
import { FormView, type Answers } from "../../../../_ui/FormView";
import { outline, pill, plain, Refusal } from "../../../../_ui/parts";

/**
 * Handed to the client on the clinic's own tablet or phone. It covers the menu,
 * so the person holding it sees the form and nothing else.
 */
export function Fill({ form, client, ticketId }: {
  form: { id: string; name: string; subheading: string | null; color: string; fields: FormField[] };
  client: { id: string; name: string; phone: string | null };
  ticketId: string | null;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [answers, setAnswers] = useState<Answers>(() =>
    Object.fromEntries(form.fields.filter((f) => f.type === "client_info").map((f) => [f.id, [client.name, client.phone ?? "", "", "", ""]])),
  );
  const [missing, setMissing] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const send = () => {
    const blank = unanswered(form.fields, answers);
    setMissing(blank);
    if (blank.length) return document.getElementById(`field-${blank[0]}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    start(async () => {
      const result = await submitFormAction({ formId: form.id, clientId: client.id, ticketId, answers });
      if (result.ok) setDone(true);
      else setFailure(result);
    });
  };
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
      <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col gap-4 p-3 sm:p-6">
        {done ? (
          <div className="m-auto flex flex-col items-center gap-3 text-center">
            <p className="text-2xl font-semibold">{t("clinic.form.thanks", { name: client.name })}</p>
            <p className="text-muted">{t("clinic.form.handBack")}</p>
            <button type="button" className={pill} onClick={() => router.back()}>{t("clinic.form.finish")}</button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 text-sm"><span className="font-medium">{client.name}</span><button type="button" className={plain} onClick={() => router.back()}>{t("common.cancel")}</button></div>
            <FormView {...form} answers={answers} missing={missing} onChange={(id, v) => { setAnswers({ ...answers, [id]: v }); setMissing(missing.filter((x) => x !== id)); }} />
            <Refusal failure={failure} />
            <button type="button" className={`${busy ? outline : pill} mb-6 min-h-12`} disabled={busy} onClick={send}>{busy ? t("common.loading") : t("clinic.form.send")}</button>
          </>
        )}
      </div>
    </div>
  );
}
