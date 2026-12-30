"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/components/ui";
import type { FormInput } from "@/lib/clinic/catalogue";
import { FORM_FIELD_TYPES, FORM_REQUIREMENTS, FORM_TEXT_TYPES, type FormField, type FormFieldType } from "@/lib/clinic/enums";
import { saveFormAction } from "../../actions";
import type { Failure } from "../../result";
import { FormView, type Answers } from "../../../_ui/FormView";
import { Check } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { iconButton, outline, Panel, pill, Refusal } from "../../../_ui/parts";

const COLORS = ["#1f6fb2", "#14213d", "#2f7d5b", "#7a4fa3", "#b0476b", "#a15c1b"];
const CHOICES: readonly FormFieldType[] = ["single", "multiple", "dropdown"];
const newId = () => `q-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

/** Three steps, as on paper: pick a start, write the questions, say when it is asked. */
export function Builder({ initial, services }: { initial: FormInput | null; services: Array<{ id: string; name: string }> }) {
  const t = useTranslations();
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3>(initial ? 2 : 1);
  const [form, setForm] = useState<FormInput>(initial ?? { id: null, name: "", subheading: "", color: COLORS[0], fields: [], requirement: "none", expiresMonths: null, serviceIds: [] });
  const [preview, setPreview] = useState(false);
  const [answers, setAnswers] = useState<Answers>({});
  const [dragged, setDragged] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();

  const make = (type: FormFieldType, label: string, extra: Partial<FormField> = {}): FormField => ({ id: newId(), type, label, ...extra });
  const templates: Record<"blank" | "consent" | "health", () => Partial<FormInput>> = {
    blank: () => ({ name: "", fields: [] }),
    consent: () => ({
      name: t("clinic.template.consent.name"),
      fields: [
        make("client_info", t("clinic.element.client_info"), { required: true }), make("paragraph", t("clinic.template.consent.text")),
        make("single", t("clinic.template.consent.agree"), { required: true, options: [t("common.yes"), t("common.no")] }),
        make("signature", t("clinic.element.signature"), { required: true }), make("date", t("common.date"), { required: true }),
      ],
    }),
    health: () => ({
      name: t("clinic.template.health.name"),
      fields: [
        make("client_info", t("clinic.element.client_info"), { required: true }),
        make("multiple", t("clinic.template.health.conditions"), { options: t("clinic.template.health.conditionList").split(";").map((s) => s.trim()) }),
        make("long", t("clinic.template.health.medicines")), make("long", t("clinic.template.health.allergies"), { required: true }),
        make("single", t("clinic.template.health.pregnant"), { options: [t("common.yes"), t("common.no"), t("clinic.template.health.notApplicable")] }),
        make("signature", t("clinic.element.signature"), { required: true }),
      ],
    }),
  };
  const change = (id: string, next: Partial<FormField>) => setForm({ ...form, fields: form.fields.map((f) => (f.id === id ? { ...f, ...next } : f)) });
  const add = (type: FormFieldType) =>
    setForm({ ...form, fields: [...form.fields, make(type, type === "client_info" || type === "signature" ? t(`clinic.element.${type}`) : "", CHOICES.includes(type) ? { options: ["", ""] } : {})] });
  const place = (id: string, to: number) => {
    const field = form.fields.find((f) => f.id === id);
    if (!field) return;
    const rest = form.fields.filter((f) => f.id !== id);
    rest.splice(Math.max(0, Math.min(rest.length, to)), 0, field);
    setForm({ ...form, fields: rest });
  };
  const save = () => start(async () => { const r = await saveFormAction(form); if (r.ok) router.push("/clinic/forms"); else setFailure(r); });

  const steps = ["template", "design", "settings"] as const;
  return (
    <>
      <div className="border-b border-rule bg-surface">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 sm:px-5">
          <Link href="/clinic/forms" className={iconButton} aria-label={t("common.back")}><Icon name="left" /></Link>
          <h1 className="min-w-0 truncate text-lg font-semibold">{form.name || t("clinic.builder.new")}</h1>
          <ol className="flex w-full flex-wrap items-center gap-2 text-sm sm:ml-auto sm:w-auto">
            {steps.map((name, i) => (
              <li key={name} aria-current={step === i + 1 ? "step" : undefined} className={`flex items-center gap-1.5 ${step === i + 1 ? "font-semibold text-accent" : "text-muted"}`}>
                <span className={`tabular flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${step === i + 1 ? "bg-accent text-accent-contrast" : "bg-surface-2"}`}>{i + 1}</span>{t(`clinic.builder.step.${name}`)}
              </li>
            ))}
          </ol>
        </div>
      </div>
      {step === 1 && (
        <div className="mx-auto grid w-full max-w-4xl gap-3 p-3 sm:grid-cols-3 sm:p-5">
          {(["blank", "consent", "health"] as const).map((name) => (
            <button key={name} type="button" onClick={() => { setForm({ ...form, ...templates[name]() }); setStep(2); }} className="flex min-h-36 flex-col items-center justify-center gap-2 rounded-lg border border-rule bg-surface p-4 text-center hover:border-accent hover:bg-accent-soft">
              <Icon name={name === "blank" ? "plus" : "forms"} size={28} className="text-accent" />
              <span className="font-semibold">{t(`clinic.template.${name}.name`)}</span>
              <span className="text-sm text-muted">{t(`clinic.template.${name}.about`)}</span>
            </button>
          ))}
        </div>
      )}
      {step === 2 && (
        <div className="mx-auto grid w-full max-w-6xl items-start gap-4 p-3 sm:p-5 lg:grid-cols-[17rem_1fr]">
          <Panel title={t("clinic.builder.elements")} className="lg:sticky lg:top-24">
            <div className="grid grid-cols-3 gap-2 p-3 lg:grid-cols-2">
              {FORM_FIELD_TYPES.map((type) => (
                <button key={type} type="button" disabled={preview} onClick={() => add(type)} className="flex min-h-12 items-center justify-center rounded-md border border-rule px-2 py-1.5 text-center text-xs font-medium hover:border-accent hover:bg-accent-soft disabled:opacity-50">{t(`clinic.element.${type}`)}</button>
              ))}
            </div>
            <fieldset className="border-t border-rule p-3">
              <legend className="sr-only">{t("clinic.builder.color")}</legend>
              <p className="mb-2 text-sm font-medium">{t("clinic.builder.color")}</p>
              <div className="flex flex-wrap gap-2">
                {COLORS.map((c) => <label key={c} className={`h-11 w-11 cursor-pointer rounded-full border-4 has-focus-visible:outline-2 ${form.color === c ? "border-accent" : "border-surface-2"}`} style={{ background: c }}><input type="radio" name="color" className="sr-only" checked={form.color === c} onChange={() => setForm({ ...form, color: c })} aria-label={c} /></label>)}
              </div>
            </fieldset>
          </Panel>
          <div className="min-w-0">
            <div className="mb-3 flex gap-1 border-b border-rule" role="tablist">
              {[false, true].map((mode) => <button key={String(mode)} type="button" role="tab" aria-selected={preview === mode} onClick={() => setPreview(mode)} className={`min-h-11 border-b-2 px-4 text-sm ${preview === mode ? "border-accent font-semibold text-accent" : "border-transparent text-muted"}`}>{t(mode ? "clinic.builder.preview" : "clinic.builder.edit")}</button>)}
            </div>
            {preview ? (
              <FormView name={form.name} subheading={form.subheading} color={form.color} fields={form.fields} answers={answers} onChange={(id, v) => setAnswers({ ...answers, [id]: v })} />
            ) : (
              <div className="flex flex-col gap-3">
                <div className="rounded-lg p-4 text-white" style={{ background: form.color }}>
                  <input value={form.name} maxLength={160} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t("clinic.builder.name")} aria-label={t("clinic.builder.name")} className="w-full rounded border border-white/50 bg-black/15 px-3 py-2 text-lg font-semibold text-white placeholder:text-white/80" />
                  <input value={form.subheading ?? ""} maxLength={500} onChange={(e) => setForm({ ...form, subheading: e.target.value })} placeholder={t("clinic.builder.subheading")} aria-label={t("clinic.builder.subheading")} className="mt-2 w-full rounded border border-white/50 bg-black/15 px-3 py-2 text-base text-white placeholder:text-white/80" />
                </div>
                {form.fields.length === 0 && <p className="rounded-lg border border-dashed border-rule p-8 text-center text-sm text-muted">{t("clinic.builder.empty")}</p>}
                <ol className="flex flex-col gap-3">
                  {form.fields.map((f, i) => (
                    <li
                      key={f.id} onDragOver={(e) => { if (dragged) e.preventDefault(); }} onDrop={() => { if (dragged) place(dragged, i); setDragged(null); }}
                      className={`rounded-lg border bg-surface p-3 ${dragged === f.id ? "border-accent opacity-50" : "border-rule"}`}
                    >
                      <div className="mb-1.5 flex items-center gap-1 text-xs font-semibold text-muted uppercase">
                        <span draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; setDragged(f.id); }} onDragEnd={() => setDragged(null)} className="cursor-grab p-1 max-lg:hidden"><Icon name="drag" size={18} /></span>
                        <span className="flex-1">{t(`clinic.element.${f.type}`)}</span>
                        <button type="button" className={iconButton} disabled={i === 0} aria-label={t("clinic.builder.up")} onClick={() => place(f.id, i - 1)}><Icon name="up" size={18} /></button>
                        <button type="button" className={iconButton} disabled={i === form.fields.length - 1} aria-label={t("clinic.builder.down")} onClick={() => place(f.id, i + 1)}><Icon name="down" size={18} /></button>
                        <button type="button" className={iconButton} aria-label={t("clinic.builder.remove")} onClick={() => setForm({ ...form, fields: form.fields.filter((x) => x.id !== f.id) })}><Icon name="trash" size={18} /></button>
                      </div>
                      {f.type === "separator" ? <hr className="border-rule" />
                        : f.type === "paragraph" ? <textarea rows={4} value={f.label} maxLength={4000} aria-label={t("clinic.builder.text")} placeholder={t("clinic.builder.text")} onChange={(e) => change(f.id, { label: e.target.value })} className={inputClass} />
                        : <input value={f.label} maxLength={500} aria-label={t(f.type === "header" ? "clinic.builder.text" : "clinic.builder.question")} placeholder={t(f.type === "header" ? "clinic.builder.text" : "clinic.builder.question")} onChange={(e) => change(f.id, { label: e.target.value })} className={inputClass} />}
                      {CHOICES.includes(f.type) && (
                        <ul className="mt-2 flex flex-col gap-1.5 border-l-2 border-rule pl-3">
                          {(f.options ?? []).map((o, x) => (
                            <li key={x} className="flex items-center gap-1">
                              <input value={o} maxLength={200} aria-label={t("clinic.builder.option", { n: x + 1 })} placeholder={t("clinic.builder.option", { n: x + 1 })} onChange={(e) => change(f.id, { options: f.options!.map((p, y) => (y === x ? e.target.value : p)) })} className={`min-w-0 flex-1 ${inputBase}`} />
                              <button type="button" className={iconButton} disabled={f.options!.length <= 1} aria-label={t("clinic.builder.removeOption")} onClick={() => change(f.id, { options: f.options!.filter((_, y) => y !== x) })}><Icon name="close" size={18} /></button>
                            </li>
                          ))}
                          <li><button type="button" className="min-h-11 text-sm font-semibold text-accent" onClick={() => change(f.id, { options: [...(f.options ?? []), ""] })}>{t("clinic.builder.addOption")}</button></li>
                        </ul>
                      )}
                      {!FORM_TEXT_TYPES.includes(f.type) && <Check checked={f.required ?? false} onChange={(required) => change(f.id, { required })}>{t("common.required")}</Check>}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </div>
      )}
      {step === 3 && (
        <div className="mx-auto w-full max-w-3xl p-3 sm:p-5">
          <Panel title={t("clinic.builder.step.settings")}>
            <div className="flex flex-col gap-4 p-4">
              <fieldset>
                <legend className="mb-1 text-sm font-medium">{t("clinic.builder.when")}</legend>
                {FORM_REQUIREMENTS.map((r) => (
                  <label key={r} className="flex min-h-11 items-center gap-2.5 text-sm"><input type="radio" name="requirement" checked={form.requirement === r} onChange={() => setForm({ ...form, requirement: r, expiresMonths: r === "expires" ? (form.expiresMonths ?? 12) : null })} className="h-5 w-5 accent-[var(--accent)]" />{t(`clinic.builder.requirementChoice.${r}`)}</label>
                ))}
              </fieldset>
              {form.requirement === "expires" && <Field label={t("clinic.builder.months")}><input type="number" min={1} max={60} inputMode="numeric" value={form.expiresMonths ?? 12} onChange={(e) => setForm({ ...form, expiresMonths: Math.max(1, Math.min(60, Math.trunc(Number(e.target.value) || 1))) })} className={`tabular ${inputClass}`} /></Field>}
              {form.requirement !== "none" && (
                <fieldset>
                  <legend className="mb-1 text-sm font-medium">{t("clinic.builder.services")}</legend>
                  <div className="grid sm:grid-cols-2">{services.map((s) => <Check key={s.id} checked={form.serviceIds.includes(s.id)} onChange={(on) => setForm({ ...form, serviceIds: on ? [...form.serviceIds, s.id] : form.serviceIds.filter((x) => x !== s.id) })}>{s.name}</Check>)}</div>
                </fieldset>
              )}
              <p className="text-sm text-muted">{t("clinic.builder.requirementHint")}</p>
            </div>
          </Panel>
        </div>
      )}
      {step > 1 && (
        <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] mt-auto border-t border-rule bg-surface px-3 py-3 md:bottom-0">
          <div className="mx-auto w-full max-w-6xl">
            <Refusal failure={failure} />
            <div className={`flex justify-end gap-2 ${failure ? "mt-2" : ""}`}>
              {step === 3 && <button type="button" className={outline} onClick={() => setStep(2)}>{t("common.back")}</button>}
              {step === 2 ? <button type="button" className={pill} disabled={form.fields.length === 0 || !form.name.trim()} onClick={() => { setFailure(null); setStep(3); }}>{t("clinic.builder.continue")}</button> : <button type="button" className={pill} disabled={busy} onClick={save}>{t("common.save")}</button>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
