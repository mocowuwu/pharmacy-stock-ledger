"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import { CLIENT_INFO, type FormField } from "@/lib/clinic/enums";
import { MAX_FORM_FILES } from "@/lib/clinic/files";
import { Icon } from "./icons";
import { outline } from "./styles";

export type Answers = Record<string, string | string[]>;

/** What came with an answer, and where to open it. */
export type FileLink = { id: string; fieldId: string; name: string };
const REMINDERS = ["whatsapp", "email", "none"] as const;
const PROMOTIONS = ["yes", "no"] as const;

/** A sheet of white paper on grey, over a band in the form's own colour. */
export function FormSheet({ color, children }: { color: string; children: ReactNode }) {
  return (
    <div className="relative grow bg-[#f1f1f4] px-3 pt-5 pb-8 sm:px-6 print:bg-surface print:p-0">
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-40 print:hidden" style={{ background: color }} />
      <div className="relative mx-auto w-full max-w-[38rem] bg-surface px-4 py-6 shadow-[var(--shadow-raised)] sm:px-7 print:max-w-none print:shadow-none">{children}</div>
    </div>
  );
}

/** Whose form it is: the clinic's own mark, or a sheet of paper in the form's colour. */
export function FormBrand({ color, brand, logo }: { color: string; brand?: string | null; logo?: string | null }) {
  return (
    <div className="flex items-center gap-4">
      {logo
        // eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app
        ? <img src={logo} alt="" className="h-11 w-11 shrink-0 rounded-md object-contain" />
        : <span aria-hidden="true" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white" style={{ background: color }}><Icon name="forms" size={24} /></span>}
      {brand && <p className="min-w-0 border-b border-field pr-6 pb-1 text-base">{brand}</p>}
    </div>
  );
}

/** One question the way it stands on the sheet, in a box of its own. */
export const questionBox = "min-w-0 scroll-mt-24 rounded-sm border p-4";

/** A form as the client sees it: to fill in, to preview, or as it was answered. */
export function FormView({ name, subheading, color, brand, logo, fields, answers, onChange, files, onFiles, links, missing = [], children }: {
  name: string; subheading?: string | null; color: string; brand?: string | null; logo?: string | null; fields: readonly FormField[]; answers: Answers;
  /** Left out when the form is only being read. */
  onChange?: (id: string, value: string | string[]) => void;
  files?: Readonly<Record<string, readonly File[]>>;
  onFiles?: (id: string, files: File[]) => void;
  links?: readonly FileLink[];
  missing?: readonly string[];
  /** Under the last question, on the same sheet. */
  children?: ReactNode;
}) {
  const t = useTranslations();
  return (
    <FormSheet color={color}>
      <FormBrand color={color} brand={brand} logo={logo} />
      <h2 className="mt-7 border-b border-field pb-1.5 text-lg text-balance">{name || t("clinic.builder.untitled")}</h2>
      {subheading && <p className="mt-2 text-sm whitespace-pre-wrap">{subheading}</p>}
      <div className="mt-6 flex flex-col gap-5">
        {fields.map((field) => {
          if (field.type === "separator") return <hr key={field.id} className="border-line" />;
          if (field.type === "header") return <h3 key={field.id} className="text-lg font-medium">{field.label}</h3>;
          if (field.type === "paragraph") return <p key={field.id} className="text-sm leading-relaxed whitespace-pre-wrap">{field.label}</p>;
          const bad = missing.includes(field.id);
          return (
            <div key={field.id} id={`field-${field.id}`} role="group" aria-labelledby={`label-${field.id}`} className={`${questionBox} break-inside-avoid ${bad ? "border-critical" : "border-line"}`}>
              <p id={`label-${field.id}`} className="mb-2.5 text-sm">{field.label}{field.required && <span className="text-critical" aria-label={t("common.required")}> *</span>}</p>
              {field.type === "file" ? (
                <Files field={field} picked={files?.[field.id]} onPick={onChange && ((list) => onFiles?.(field.id, list))} links={links?.filter((l) => l.fieldId === field.id)} />
              ) : onChange ? <FieldInput field={field} value={answers[field.id]} onChange={(v) => onChange(field.id, v)} /> : <Answer field={field} value={answers[field.id]} />}
              {bad && <p className="mt-1.5 text-sm text-critical">{t("clinic.form.answerThis")}</p>}
            </div>
          );
        })}
        {children}
      </div>
    </FormSheet>
  );
}

export function Files({ field, picked = [], onPick, links = [] }: { field: FormField; picked?: readonly File[]; onPick?: (files: File[]) => void; links?: readonly FileLink[] }) {
  const t = useTranslations();
  if (!onPick) {
    return links.length === 0 ? <p className="text-sm text-faint">–</p> : (
      <ul className="flex flex-col">{links.map((l) => <li key={l.id}><a href={`/clinic/forms/files/${l.id}`} target="_blank" rel="noreferrer" className="flex min-h-11 items-center text-sm font-medium break-all text-accent hover:underline">{l.name}</a></li>)}</ul>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <input
        type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" aria-label={field.label}
        onChange={(e) => onPick([...(e.target.files ?? [])].slice(0, MAX_FORM_FILES))}
        className="block w-full rounded-sm border border-dashed border-line p-3 text-sm file:mr-3 file:min-h-11 file:rounded file:border file:border-solid file:border-accent file:bg-surface file:px-4 file:font-medium file:text-accent pointer-fine:file:min-h-9"
      />
      <p className="text-xs text-muted">{picked.length ? picked.map((f) => f.name).join(", ") : t("clinic.form.fileHint", { max: MAX_FORM_FILES })}</p>
    </div>
  );
}

function Answer({ field, value }: { field: FormField; value: string | string[] | undefined }) {
  const t = useTranslations();
  if (field.type === "signature" && typeof value === "string" && value.startsWith("data:image/png;base64,")) {
    // eslint-disable-next-line @next/next/no-img-element -- a drawing kept inside the answer itself
    return <img src={value} alt={field.label} className="h-28 max-w-full rounded border border-line bg-white" />;
  }
  if (field.type === "client_info" && Array.isArray(value)) {
    return (
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
        {CLIENT_INFO.map((key, i) => value[i] && <div key={key} className="contents"><dt className="text-muted">{t(`clinic.info.${key}`)}</dt><dd>{key === "reminders" ? t(`clinic.info.by.${value[i] as "none"}`) : key === "promotions" ? t(value[i] === "yes" ? "common.yes" : "common.no") : value[i]}</dd></div>)}
      </dl>
    );
  }
  const text = Array.isArray(value) ? value.join(", ") : value;
  return <p className="text-sm whitespace-pre-wrap">{text || <span className="text-faint">–</span>}</p>;
}

/** Where an answer goes: written on a line, ticked, chosen, drawn. */
export function FieldInput({ field, value, onChange }: { field: FormField; value: string | string[] | undefined; onChange: (v: string | string[]) => void }) {
  const t = useTranslations();
  const text = typeof value === "string" ? value : "";
  const list = Array.isArray(value) ? value : [];
  const set = (i: number, v: string) => onChange(CLIENT_INFO.map((_, x) => (x === i ? v : (list[x] ?? ""))));
  const tick = "flex min-h-11 items-center gap-2.5 text-sm pointer-fine:min-h-8";
  const line = "w-full border-0 border-b border-line bg-transparent px-2 py-1.5 min-h-11 text-base outline-none placeholder:text-muted focus:border-accent pointer-fine:min-h-8 pointer-fine:text-sm";
  const box = "h-5 w-5 shrink-0 accent-[var(--accent)]";
  switch (field.type) {
    case "long":
      return <textarea rows={4} maxLength={8000} value={text} aria-label={field.label} onChange={(e) => onChange(e.target.value)} className={inputClass} />;
    case "single":
      return <>{(field.options ?? []).map((o) => <label key={o} className={tick}><input type="radio" name={field.id} checked={text === o} onChange={() => onChange(o)} className={box} />{o}</label>)}</>;
    case "multiple":
      return <>{(field.options ?? []).map((o) => <label key={o} className={tick}><input type="checkbox" checked={list.includes(o)} onChange={(e) => onChange(e.target.checked ? [...list, o] : list.filter((x) => x !== o))} className={box} />{o}</label>)}</>;
    case "dropdown":
      return <select value={text} aria-label={field.label} onChange={(e) => onChange(e.target.value)} className={inputClass}><option value="">{t("clinic.form.choose")}</option>{(field.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>;
    case "scale":
      return (
        <div className="flex flex-wrap gap-1.5">
          {Array.from({ length: 10 }, (_, i) => String(i + 1)).map((n) => (
            <label key={n} className={`tabular flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border text-sm has-focus-visible:outline-2 ${text === n ? "border-accent bg-accent text-accent-contrast" : "border-line"}`}><input type="radio" name={field.id} checked={text === n} onChange={() => onChange(n)} className="sr-only" />{n}</label>
          ))}
        </div>
      );
    case "date": case "time":
      return <input type={field.type} value={text} aria-label={field.label} onChange={(e) => onChange(e.target.value)} className={inputClass} />;
    case "signature":
      return <Signature value={text} onChange={onChange} label={field.label} />;
    case "client_info":
      return (
        <div className="flex max-w-md flex-col gap-1.5">
          {CLIENT_INFO.map((key, i) => {
            const label = t(`clinic.info.${key}`);
            if (key === "birthday" || key === "reminders" || key === "promotions") {
              return (
                <label key={key} className="flex flex-wrap items-center gap-x-3 text-sm text-muted">{label}
                  {key === "birthday" ? <input type="date" value={list[i] ?? ""} onChange={(e) => set(i, e.target.value)} className={`${line} w-auto! text-foreground`} /> : (
                    <select value={list[i] ?? ""} onChange={(e) => set(i, e.target.value)} className={`${line} w-auto! text-foreground`}>
                      <option value="">{t("clinic.form.choose")}</option>
                      {key === "reminders" ? REMINDERS.map((o) => <option key={o} value={o}>{t(`clinic.info.by.${o}`)}</option>) : PROMOTIONS.map((o) => <option key={o} value={o}>{t(o === "yes" ? "common.yes" : "common.no")}</option>)}
                    </select>
                  )}
                </label>
              );
            }
            return <input key={key} type={key === "phone" ? "tel" : key === "email" ? "email" : "text"} value={list[i] ?? ""} maxLength={300} placeholder={label} aria-label={label} onChange={(e) => set(i, e.target.value)} className={line} />;
          })}
        </div>
      );
    default:
      return <input type="text" maxLength={500} value={text} aria-label={field.label} onChange={(e) => onChange(e.target.value)} className={inputClass} />;
  }
}

/** Drawn with a finger, a pen or the mouse, and kept as a small picture. */
function Signature({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const t = useTranslations();
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  useEffect(() => {
    if (value) return;
    const canvas = ref.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
  }, [value]);
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - box.left) / box.width) * 600, ((e.clientY - box.top) / box.height) * 200] as const;
  };
  return (
    <div className="flex flex-col items-start gap-2">
      <canvas
        ref={ref} width={600} height={200} role="img" aria-label={label}
        className="aspect-[3/1] w-full max-w-xl touch-none rounded-sm border border-line bg-white"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          const pen = e.currentTarget.getContext("2d")!;
          pen.lineWidth = 3; pen.lineCap = "round"; pen.lineJoin = "round"; pen.strokeStyle = "#14213d";
          pen.beginPath(); pen.moveTo(...at(e));
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const pen = e.currentTarget.getContext("2d")!;
          pen.lineTo(...at(e)); pen.stroke();
        }}
        onPointerUp={(e) => { if (!drawing.current) return; drawing.current = false; onChange(e.currentTarget.toDataURL("image/png")); }}
        onPointerCancel={() => { drawing.current = false; }}
      />
      <div className="flex items-center gap-3 text-sm text-muted"><button type="button" className={outline} disabled={!value} onClick={() => onChange("")}>{t("clinic.form.clearSignature")}</button>{t("clinic.form.signHere")}</div>
    </div>
  );
}
