"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import type { FormInput } from "@/lib/clinic/catalogue";
import { FORM_FIELD_TYPES, FORM_REQUIREMENTS, FORM_TEXT_TYPES, type FormField, type FormFieldType } from "@/lib/clinic/enums";
import { saveFormAction } from "../../actions";
import type { Failure } from "../../result";
import { FieldInput, Files, FormBrand, FormSheet, FormView, questionBox, type Answers } from "../../../_ui/FormView";
import { Check, CountInput, Radios, YesNo } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { CloseRecord, Dialog, Panel, Refusal } from "../../../_ui/parts";
import { TickList } from "../../../_ui/pickers";
import { column, iconButton, outline, plain, primary } from "../../../_ui/styles";

const COLORS = ["#1f6fb2", "#14213d", "#2f7d5b", "#7a4fa3", "#b0476b", "#a15c1b"];
const TEMPLATES = ["blank", "consent", "waiver", "health", "photos", "feedback"] as const;
const CHOICES: readonly FormFieldType[] = ["single", "multiple", "dropdown"];
const newId = () => `q-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

/** Three steps, as on paper: pick a start, write the questions, say when it is asked. */
export function Builder({ initial, services, brand, logo, links, samples }: {
  initial: FormInput | null; services: Array<{ id: string; name: string }>; brand: string; logo: string | null;
  /** Template paragraphs still waiting for the clinic's own words. A client must never be asked to sign one. */
  samples: string[];
  /** Whether a form can be sent as a link at all. */
  links: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3>(initial ? 2 : 1);
  const [form, setForm] = useState<FormInput>(initial ?? { id: null, name: "", subheading: "", color: COLORS[0], fields: [], requirement: "none", expiresMonths: null, serviceIds: [], autoSend: false, showLogo: false, draft: false });
  const [preview, setPreview] = useState(false);
  const [side, setSide] = useState<"elements" | "look">("elements");
  /** On a phone the elements come up over the sheet instead of standing beside it. */
  const [sheet, setSheet] = useState(false);
  const [folded, setFolded] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [files, setFiles] = useState<Record<string, File[]>>({});
  const [dragged, setDragged] = useState<{ id: string } | { type: FormFieldType } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();

  const make = (type: FormFieldType, label: string, extra: Partial<FormField> = {}): FormField => ({ id: newId(), type, label, ...extra });
  const templates: Record<(typeof TEMPLATES)[number], () => Partial<FormInput>> = {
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
    waiver: () => ({
      name: t("clinic.template.waiver.name"),
      fields: [
        make("client_info", t("clinic.element.client_info"), { required: true }), make("header", t("clinic.template.waiver.heading")), make("paragraph", t("clinic.template.waiver.text")),
        make("multiple", t("clinic.template.waiver.confirm"), { required: true, options: t("clinic.template.waiver.points").split(";").map((s) => s.trim()) }),
        make("signature", t("clinic.element.signature"), { required: true }), make("date", t("common.date"), { required: true }),
      ],
    }),
    photos: () => ({
      name: t("clinic.template.photos.name"),
      fields: [
        make("paragraph", t("clinic.template.photos.text")),
        make("single", t("clinic.template.photos.use"), { required: true, options: t("clinic.template.photos.uses").split(";").map((s) => s.trim()) }),
        make("file", t("clinic.template.photos.upload")), make("signature", t("clinic.element.signature"), { required: true }),
      ],
    }),
    feedback: () => ({
      name: t("clinic.template.feedback.name"),
      fields: [
        make("scale", t("clinic.template.feedback.rate"), { required: true }), make("long", t("clinic.template.feedback.liked")),
        make("long", t("clinic.template.feedback.better")), make("single", t("clinic.template.feedback.again"), { options: [t("common.yes"), t("common.no")] }),
      ],
    }),
  };
  const copy = (field: FormField) => {
    const fields = [...form.fields];
    const twin = { ...field, id: newId(), options: field.options && [...field.options] };
    fields.splice(fields.findIndex((f) => f.id === field.id) + 1, 0, twin);
    setForm({ ...form, fields });
    setChosen(twin.id);
  };
  const change = (id: string, next: Partial<FormField>) => setForm({ ...form, fields: form.fields.map((f) => (f.id === id ? { ...f, ...next } : f)) });
  /** After the question being worked on, or last. */
  const add = (type: FormFieldType, at?: number) => {
    const field = make(type, type === "client_info" || type === "signature" ? t(`clinic.element.${type}`) : "", CHOICES.includes(type) ? { options: ["", ""] } : {});
    const fields = [...form.fields];
    const after = fields.findIndex((f) => f.id === chosen);
    fields.splice(at ?? (after < 0 ? fields.length : after + 1), 0, field);
    setForm({ ...form, fields });
    setChosen(field.id);
    setPreview(false);
    setSheet(false);
  };
  const place = (id: string, to: number) => {
    const field = form.fields.find((f) => f.id === id);
    if (!field) return;
    const rest = form.fields.filter((f) => f.id !== id);
    rest.splice(Math.max(0, Math.min(rest.length, to)), 0, field);
    setForm({ ...form, fields: rest });
  };
  const drop = (at: number) => {
    if (dragged) { if ("id" in dragged) place(dragged.id, at); else add(dragged.type, at); }
    setDragged(null);
  };
  const unwritten = form.fields.some((f) => samples.includes(f.label.trim()));
  const save = (draft: boolean) => start(async () => { const r = await saveFormAction({ ...form, draft }); if (r.ok) router.push("/clinic/forms"); else setFailure(r); });

  const steps = ["template", "design", "settings"] as const;
  const reach = (n: number) => (n === 3 ? form.fields.length > 0 && form.name.trim() !== "" : true);
  const underlined = "w-full border-0 border-b border-field bg-transparent px-2.5 pb-1.5 min-h-11 outline-none placeholder:text-faint focus:border-accent pointer-fine:min-h-8";
  const sideTabs = (
    <div role="tablist" className="flex">
      {(["elements", "look"] as const).map((key) => <button key={key} type="button" role="tab" aria-selected={side === key} onClick={() => setSide(key)} className={`min-h-11 border-b-2 px-6 text-sm pointer-fine:min-h-9 ${side === key ? "border-accent font-medium text-accent" : "border-transparent"}`}>{t(`clinic.builder.${key}`)}</button>)}
    </div>
  );
  const sideBody = side === "elements" ? (
    [FORM_FIELD_TYPES.filter((x) => !FORM_TEXT_TYPES.includes(x)), FORM_TEXT_TYPES].map((group, i) => (
      <section key={i} className="border-b border-line p-3.5 pb-5 last:max-lg:border-b-0">
        <h2 className="mb-3 text-sm text-muted">{t(i === 0 ? "clinic.builder.questions" : "clinic.builder.texts")}</h2>
        <div className="grid grid-cols-3 gap-3">
          {group.map((type) => (
            <button
              key={type} type="button" draggable onClick={() => add(type)} onDragStart={(e) => { e.dataTransfer.effectAllowed = "copyMove"; setDragged({ type }); }} onDragEnd={() => setDragged(null)}
              className="flex min-h-15 flex-col items-center justify-center gap-1 rounded-sm border border-line px-0.5 text-center text-xs leading-tight text-muted hover:border-accent hover:bg-accent-soft hover:text-accent"
            >
              <Icon name={type === "date" ? "calendar" : type === "time" ? "schedule" : type === "client_info" ? "employees" : type} size={22} />{t(`clinic.element.${type}`)}
            </button>
          ))}
        </div>
      </section>
    ))
  ) : (
    <div className="p-3.5">
      <fieldset>
        <legend className="mb-3 text-sm text-muted">{t("clinic.builder.color")}</legend>
        <div className="flex flex-wrap items-center gap-2.5">
          {COLORS.map((c) => <label key={c} className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-white has-focus-visible:ring-2 has-focus-visible:ring-accent has-focus-visible:ring-offset-2 pointer-fine:h-9 pointer-fine:w-9`} style={{ background: c }}><input type="radio" name="color" className="sr-only" checked={form.color === c} onChange={() => setForm({ ...form, color: c })} aria-label={c} />{form.color === c && <Icon name="check" size={18} />}</label>)}
          <input type="color" value={form.color} aria-label={t("clinic.builder.ownColor")} title={t("clinic.builder.ownColor")} onChange={(e) => setForm({ ...form, color: e.target.value })} className="h-11 w-14 cursor-pointer rounded border border-field bg-surface p-1 pointer-fine:h-9" />
        </div>
      </fieldset>
      <div className="mt-4"><Check checked={form.showLogo ?? false} disabled={!logo} onChange={(showLogo) => setForm({ ...form, showLogo })}>{t("clinic.builder.showLogo")}</Check></div>
      {!logo && <Link href="/clinic/settings/website#pictures" className="text-sm text-accent hover:underline">{t("clinic.builder.addLogo")}</Link>}
    </div>
  );
  return (
    <>
      <div className="relative z-20 flex flex-wrap sm:sticky sm:top-14 items-center gap-x-5 border-b border-rule bg-surface pr-4 pl-14 sm:pr-6 lg:pl-60">
        <CloseRecord to="/clinic/forms" back className="absolute top-0.5 left-2" />
        <h1 className="min-h-12 min-w-0 flex-1 truncate py-2.5 text-lg max-sm:w-full max-sm:flex-none">{t(initial ? "clinic.builder.editTitle" : "clinic.builder.new")}</h1>
        <ol className="flex items-center gap-2 pb-2 max-sm:-ml-10 max-sm:w-full sm:pb-0">
          {steps.map((name, i) => {
            const [n, now] = [(i + 1) as 1 | 2 | 3, step === i + 1];
            return (
              <li key={name} className="flex items-center gap-2">
                {i > 0 && <Icon name="right" size={16} className="text-muted" />}
                <button type="button" aria-current={now ? "step" : undefined} disabled={now || !reach(n)} onClick={() => setStep(n)} className={`min-h-11 text-left text-xs leading-tight uppercase pointer-fine:min-h-9 ${now ? "font-medium text-accent" : n < step ? "text-accent hover:underline" : "text-muted"}`}>
                  <span className="block">{t("clinic.builder.stepNumber", { n })}</span><span className={now ? "" : "max-sm:sr-only"}>{t(`clinic.builder.step.${name}`)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      {step === 1 && (
        <div className={column}>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            {TEMPLATES.map((name) => (
              <button key={name} type="button" onClick={() => { setForm({ ...form, ...templates[name]() }); setStep(2); }} className="flex min-h-40 flex-col items-center justify-center gap-2 rounded border border-line bg-surface p-4 text-center hover:border-accent hover:bg-accent-soft">
                <Icon name={name === "blank" ? "plus" : "forms"} size={28} className="text-(--clinic-icon)" />
                <span className="font-medium">{t(`clinic.template.${name}.name`)}</span>
                <span className="text-sm text-muted">{t(`clinic.template.${name}.about`)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="flex flex-1 items-stretch">
          {!folded && (
            <aside className="w-[19rem] shrink-0 border-r border-line bg-surface max-lg:hidden">
              <div className="sticky top-[6.5rem] max-h-[calc(100dvh-6.5rem)] overflow-y-auto">
                <div className="flex items-end justify-between border-b border-rule pr-2">{sideTabs}<button type="button" className={iconButton} aria-label={t("clinic.builder.fold")} onClick={() => setFolded(true)}><Icon name="left" size={18} /></button></div>
                {sideBody}
              </div>
            </aside>
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="relative flex items-end justify-center border-b border-rule" role="tablist">
              {folded && <button type="button" className={`${iconButton} absolute top-0.5 left-2 max-lg:hidden`} aria-label={t("clinic.builder.unfold")} onClick={() => setFolded(false)}><Icon name="right" size={18} /></button>}
              {[false, true].map((mode) => <button key={String(mode)} type="button" role="tab" aria-selected={preview === mode} onClick={() => setPreview(mode)} className={`min-h-11 border-b-2 px-7 text-sm pointer-fine:min-h-9 ${preview === mode ? "border-accent font-medium text-accent" : "border-transparent"}`}>{t(mode ? "clinic.builder.preview" : "clinic.builder.edit")}</button>)}
            </div>
            <div className="flex flex-1 flex-col">
              {preview ? (
                <FormView brand={brand} logo={form.showLogo ? logo : null} files={files} onFiles={(id, list) => setFiles({ ...files, [id]: list })} name={form.name} subheading={form.subheading} color={form.color} fields={form.fields} answers={answers} onChange={(id, v) => setAnswers({ ...answers, [id]: v })} />
              ) : (
                <FormSheet color={form.color}>
                  <FormBrand color={form.color} brand={brand} logo={form.showLogo ? logo : null} />
                  <input value={form.name} maxLength={160} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t("clinic.builder.name")} aria-label={t("clinic.builder.name")} className={`${underlined} mt-7 text-lg`} />
                  <input value={form.subheading ?? ""} maxLength={500} onChange={(e) => setForm({ ...form, subheading: e.target.value })} placeholder={t("clinic.builder.subheading")} aria-label={t("clinic.builder.subheading")} className={`${underlined} mt-2 text-base pointer-fine:text-sm`} />
                  {form.fields.length === 0 && (
                    <p onDragOver={(e) => { if (dragged) e.preventDefault(); }} onDrop={() => drop(0)} className="mt-6 rounded-sm border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{t("clinic.builder.empty")}</p>
                  )}
                  <ol className="mt-6 flex flex-col gap-5">
                    {form.fields.map((f, i) => (
                      <li key={f.id} onDragOver={(e) => { if (dragged) e.preventDefault(); }} onDrop={() => drop(i)} className={dragged && "id" in dragged && dragged.id === f.id ? "opacity-40" : ""}>
                        {chosen === f.id ? (
                          <div className={`${questionBox} border-accent shadow-[var(--shadow-raised)]`}>
                            <div className="-mt-1 mb-2 flex items-center gap-1 text-xs text-muted">
                              <span draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = "copyMove"; setDragged({ id: f.id }); }} onDragEnd={() => setDragged(null)} className="cursor-grab p-1 max-lg:hidden"><Icon name="drag" size={18} /></span>
                              <span className="flex-1">{t(`clinic.element.${f.type}`)}</span>
                              <button type="button" className={plain} onClick={() => setChosen(null)}>{t("clinic.done")}</button>
                            </div>
                            {f.type === "separator" ? <hr className="my-3 border-line" />
                              : f.type === "paragraph" ? <textarea rows={4} value={f.label} maxLength={4000} aria-label={t("clinic.builder.text")} placeholder={t("clinic.builder.text")} onChange={(e) => change(f.id, { label: e.target.value })} className={inputClass} />
                              : <input value={f.label} maxLength={500} aria-label={t(f.type === "header" ? "clinic.builder.text" : "clinic.builder.question")} placeholder={t(f.type === "header" ? "clinic.builder.text" : "clinic.builder.question")} onChange={(e) => change(f.id, { label: e.target.value })} className={inputClass} />}
                            {CHOICES.includes(f.type) ? (
                              <ul className="mt-2.5 flex flex-col gap-1.5">
                                {(f.options ?? []).map((o, x) => (
                                  <li key={x} className="flex items-center gap-2">
                                    <span aria-hidden="true" className={`h-4 w-4 shrink-0 border border-field ${f.type === "multiple" ? "rounded-sm" : "rounded-full"}`} />
                                    <input value={o} maxLength={200} aria-label={t("clinic.builder.option", { n: x + 1 })} placeholder={t("clinic.builder.option", { n: x + 1 })} onChange={(e) => change(f.id, { options: f.options!.map((p, y) => (y === x ? e.target.value : p)) })} className={`min-w-0 flex-1 ${inputBase}`} />
                                    <button type="button" className={iconButton} disabled={f.options!.length <= 1} aria-label={t("clinic.builder.removeOption")} onClick={() => change(f.id, { options: f.options!.filter((_, y) => y !== x) })}><Icon name="close" size={18} /></button>
                                  </li>
                                ))}
                                <li><button type="button" className={plain} onClick={() => change(f.id, { options: [...(f.options ?? []), ""] })}><Icon name="plus" size={18} /> {t("clinic.builder.addOption")}</button></li>
                              </ul>
                            ) : !FORM_TEXT_TYPES.includes(f.type) && <Look field={f} />}
                            <div className="-mb-2 mt-3 flex flex-wrap items-center justify-end gap-1 border-t border-rule pt-1.5">
                              {!FORM_TEXT_TYPES.includes(f.type) && <span className="mr-auto"><Check checked={f.required ?? false} onChange={(required) => change(f.id, { required })}>{t("common.required")}</Check></span>}
                              <button type="button" className={iconButton} disabled={i === 0} aria-label={t("clinic.builder.up")} onClick={() => place(f.id, i - 1)}><Icon name="up" size={18} /></button>
                              <button type="button" className={`${iconButton} [&_svg]:rotate-180`} disabled={i === form.fields.length - 1} aria-label={t("clinic.builder.down")} onClick={() => place(f.id, i + 1)}><Icon name="up" size={18} /></button>
                              <button type="button" className={iconButton} aria-label={t("clinic.builder.duplicate")} onClick={() => copy(f)}><Icon name="copy" size={18} /></button>
                              <button type="button" className={iconButton} aria-label={t("clinic.builder.remove")} onClick={() => setForm({ ...form, fields: form.fields.filter((x) => x.id !== f.id) })}><Icon name="trash" size={18} /></button>
                            </div>
                          </div>
                        ) : (
                          <div
                            draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = "copyMove"; setDragged({ id: f.id }); }} onDragEnd={() => setDragged(null)}
                            className={`relative ${FORM_TEXT_TYPES.includes(f.type) ? "min-h-11 rounded-sm border border-transparent hover:border-accent" : `${questionBox} border-line hover:border-accent`}`}
                          >
                            {f.type === "separator" ? <span className="my-5 block border-t border-line" />
                              : f.type === "header" ? <span className="text-lg font-medium">{f.label || t("clinic.builder.text")}</span>
                              : f.type === "paragraph" ? <span className="text-sm leading-relaxed whitespace-pre-wrap">{f.label || t("clinic.builder.text")}</span>
                              : <><span className={`text-sm ${f.label ? "" : "text-faint"}`}>{f.label || t("clinic.builder.question")}{f.required && <span className="text-critical"> *</span>}</span><Look field={f} /></>}
                            <button type="button" onClick={() => setChosen(f.id)} aria-label={t("clinic.builder.change", { name: f.label || t(`clinic.element.${f.type}`) })} className="absolute inset-0 h-full w-full cursor-pointer" />
                          </div>
                        )}
                      </li>
                    ))}
                  </ol>
                </FormSheet>
              )}
            </div>
          </div>
        </div>
      )}
      {step === 3 && (
        <div className={column}>
          <Panel title={t("clinic.builder.when")}>
            <div className="px-5 pb-4">
              <Radios
                label={t("clinic.builder.when")} value={form.requirement} options={FORM_REQUIREMENTS.map((r) => ({ value: r, label: t(`clinic.builder.requirementChoice.${r}`) }))}
                onChange={(requirement) => setForm({ ...form, requirement, expiresMonths: requirement === "expires" ? (form.expiresMonths ?? 12) : null })}
              />
              {form.requirement === "expires" && <div className="mt-1 max-w-60"><Field label={t("clinic.builder.months")}><CountInput value={form.expiresMonths ?? 12} min={1} max={60} label={t("clinic.builder.months")} onChange={(expiresMonths) => setForm({ ...form, expiresMonths })} /></Field></div>}
              <p className="mt-2 text-sm text-muted">{t("clinic.builder.requirementHint")}</p>
            </div>
          </Panel>
          {form.requirement !== "none" && (
            <>
              <Panel title={t("clinic.builder.services")}><div className="px-5 pt-1 pb-5"><TickList label={t("clinic.builder.services")} options={services} value={form.serviceIds} onChange={(serviceIds) => setForm({ ...form, serviceIds })} /></div></Panel>
              <Panel title={t("clinic.builder.sending")}>
                <div className="px-5 pb-4">
                  <YesNo on={form.autoSend ?? false} disabled={!links} onChange={(autoSend) => setForm({ ...form, autoSend })}>{t("clinic.builder.autoSend")}</YesNo>
                  <p className="text-sm text-muted">{t(links ? "clinic.builder.autoSendHint" : "clinic.message.needsSite")}</p>
                </div>
              </Panel>
            </>
          )}
        </div>
      )}
      {step > 1 && (
        <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-10 mt-auto border-t border-rule bg-surface px-3 py-2.5 sm:px-6 md:bottom-0">
          <Refusal failure={failure} />
          {step === 3 && unwritten && <p className="pb-2 text-right text-sm text-muted">{t("clinic.builder.stillToWrite")}</p>}
          <div className={`flex flex-wrap justify-end gap-2.5 ${failure ? "mt-2" : ""}`}>
            {step === 2 && <button type="button" className={`${outline} mr-auto lg:hidden`} onClick={() => setSheet(true)}><Icon name="plus" size={18} /> {t("clinic.builder.elements")}</button>}
            <button type="button" className={outline} disabled={busy || !form.name.trim()} onClick={() => save(true)}>{t("clinic.builder.saveDraft")}</button>
            {step === 2 ? <button type="button" className={primary} disabled={!reach(3)} onClick={() => { setFailure(null); setStep(3); }}>{t("clinic.builder.continue")}</button> : <button type="button" className={primary} disabled={busy || unwritten} onClick={() => save(false)}>{t("clinic.builder.publish")}</button>}
          </div>
        </div>
      )}
      {sheet && <Dialog title={t("clinic.builder.elements")} tabs={sideTabs} onClose={() => setSheet(false)}><div className="-mx-5 -mt-2">{sideBody}</div></Dialog>}
    </>
  );
}

/** What a question will look like, to see and not to touch. */
function Look({ field }: { field: FormField }) {
  const options = field.options?.some((o) => o.trim()) ? field.options.filter((o) => o.trim()) : field.options?.map((_, i) => `${i + 1}`);
  return <div inert className="pointer-events-none mt-2.5 opacity-60">{field.type === "file" ? <Files field={field} onPick={() => undefined} /> : <FieldInput field={{ ...field, options }} value={undefined} onChange={() => undefined} />}</div>;
}
