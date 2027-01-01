"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CLIENT_INFO, type FormField } from "@/lib/clinic/enums";
import { MAX_FORM_TOTAL_BYTES } from "@/lib/clinic/files";
import { unanswered } from "@/lib/clinic/forms";
import type { Failure, Result } from "../clinic/result";
import { FormView, type Answers } from "./FormView";
import { smaller } from "./pictures";
import { Refusal } from "./parts";
import { outline, primary } from "./styles";

export type FillableForm = { id: string; name: string; subheading: string | null; color: string; fields: FormField[]; showLogo: boolean };
export type KnownDetails = Partial<Record<(typeof CLIENT_INFO)[number], string | null>>;

/** Puts the answers and the files of a form into one request. */
export function formBody(answers: Answers, files: Record<string, File[]>, extra: Record<string, string> = {}) {
  const body = new FormData();
  body.set("answers", JSON.stringify(answers));
  for (const [key, value] of Object.entries(extra)) body.set(key, value);
  for (const [id, list] of Object.entries(files)) for (const file of list) body.append(`file:${id}`, file);
  return body;
}

/** A form being answered, on the clinic's tablet or the client's own phone. */
export function FormFill({ form, brand, logo, known, send, onDone, busyLabel }: {
  form: FillableForm; brand: string; logo: string | null; known: KnownDetails;
  send: (answers: Answers, files: Record<string, File[]>) => Promise<Result<unknown>>; onDone: () => void; busyLabel?: ReactNode;
}) {
  const t = useTranslations();
  const [answers, setAnswers] = useState<Answers>(() =>
    Object.fromEntries(form.fields.filter((f) => f.type === "client_info").map((f) => [f.id, CLIENT_INFO.map((key) => known[key] ?? "")])),
  );
  const [files, setFiles] = useState<Record<string, File[]>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const submit = () => {
    const named = { ...answers, ...Object.fromEntries(Object.entries(files).map(([id, list]) => [id, list.map((f) => f.name)])) };
    const blank = unanswered(form.fields, named);
    setMissing(blank);
    if (blank.length) return document.getElementById(`field-${blank[0]}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    start(async () => {
      if (Object.values(files).flat().reduce((sum, f) => sum + f.size, 0) > MAX_FORM_TOTAL_BYTES) {
        return setFailure({ ok: false, error: "clinic.errors.file_too_large", code: "file_too_large" });
      }
      const result = await send(answers, files);
      if (result.ok) onDone();
      else setFailure(result);
    });
  };
  const touched = (id: string) => setMissing(missing.filter((x) => x !== id));
  return (
    <FormView
      {...form} brand={brand} logo={form.showLogo ? logo : null} answers={answers} missing={missing} files={files}
      onChange={(id, v) => { setAnswers({ ...answers, [id]: v }); touched(id); }}
      onFiles={async (id, picked) => { const small = await Promise.all(picked.map((f) => smaller(f))); setFiles((now) => ({ ...now, [id]: small })); touched(id); }}
    >
      <Refusal failure={failure} />
      <button type="button" className={`${busy ? outline : primary} min-h-12 self-end px-8`} disabled={busy} onClick={submit}>{busy ? (busyLabel ?? t("common.loading")) : t("clinic.form.send")}</button>
    </FormView>
  );
}
