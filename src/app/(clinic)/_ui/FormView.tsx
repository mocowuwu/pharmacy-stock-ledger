"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/components/ui";
import type { FormField } from "@/lib/clinic/enums";
import { outline } from "./parts";

export type Answers = Record<string, string | string[]>;

/** The client's own details, kept in this order so the answer can be read back. */
export const CLIENT_INFO = ["name", "phone", "email", "address", "birthday"] as const;

/** A form as the client sees it: to fill in, to preview, or as it was answered. */
export function FormView({ name, subheading, color, fields, answers, onChange, missing = [] }: {
  name: string; subheading?: string | null; color: string; fields: readonly FormField[]; answers: Answers;
  /** Left out when the form is only being read. */
  onChange?: (id: string, value: string | string[]) => void;
  missing?: readonly string[];
}) {
  const t = useTranslations();
  return (
    <article className="overflow-hidden rounded-lg border border-rule bg-surface">
      <header className="px-5 py-6 text-white" style={{ background: color }}>
        <h2 className="text-xl font-semibold text-balance">{name || t("clinic.builder.untitled")}</h2>
        {subheading && <p className="mt-1 text-sm whitespace-pre-wrap">{subheading}</p>}
      </header>
      <div className="flex flex-col gap-5 p-5">
        {fields.map((field) => {
          if (field.type === "separator") return <hr key={field.id} className="border-rule" />;
          if (field.type === "header") return <h3 key={field.id} className="text-lg font-semibold">{field.label}</h3>;
          if (field.type === "paragraph") return <p key={field.id} className="text-sm leading-relaxed whitespace-pre-wrap">{field.label}</p>;
          const bad = missing.includes(field.id);
          return (
            <fieldset key={field.id} id={`field-${field.id}`} className={`min-w-0 scroll-mt-24 ${bad ? "rounded-md border border-critical p-3" : ""}`}>
              <legend className="mb-1.5 text-sm font-medium">{field.label}{field.required && <span className="text-critical" aria-label={t("common.required")}> *</span>}</legend>
              {onChange ? <Input field={field} value={answers[field.id]} onChange={(v) => onChange(field.id, v)} /> : <Answer field={field} value={answers[field.id]} />}
              {bad && <p className="mt-1.5 text-sm text-critical">{t("clinic.form.answerThis")}</p>}
            </fieldset>
          );
        })}
      </div>
    </article>
  );
}

function Answer({ field, value }: { field: FormField; value: string | string[] | undefined }) {
  const t = useTranslations();
  if (field.type === "signature" && typeof value === "string" && value.startsWith("data:image/png;base64,")) {
    // eslint-disable-next-line @next/next/no-img-element -- a drawing kept inside the answer itself
    return <img src={value} alt={field.label} className="h-28 max-w-full rounded-md border border-rule bg-white" />;
  }
  if (field.type === "client_info" && Array.isArray(value)) {
    return (
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
        {CLIENT_INFO.map((key, i) => value[i] && <div key={key} className="contents"><dt className="text-muted">{t(`clinic.info.${key}`)}</dt><dd>{value[i]}</dd></div>)}
      </dl>
    );
  }
  const text = Array.isArray(value) ? value.join(", ") : value;
  return <p className="text-sm whitespace-pre-wrap">{text || <span className="text-faint">–</span>}</p>;
}

function Input({ field, value, onChange }: { field: FormField; value: string | string[] | undefined; onChange: (v: string | string[]) => void }) {
  const t = useTranslations();
  const text = typeof value === "string" ? value : "";
  const list = Array.isArray(value) ? value : [];
  const tick = "flex min-h-11 items-center gap-2.5 text-sm";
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
            <label key={n} className={`tabular flex h-11 w-11 cursor-pointer items-center justify-center rounded-md border text-sm font-semibold has-focus-visible:outline-2 ${text === n ? "border-accent bg-accent text-accent-contrast" : "border-rule"}`}><input type="radio" name={field.id} checked={text === n} onChange={() => onChange(n)} className="sr-only" />{n}</label>
          ))}
        </div>
      );
    case "date": case "time":
      return <input type={field.type} value={text} aria-label={field.label} onChange={(e) => onChange(e.target.value)} className={inputClass} />;
    case "signature":
      return <Signature value={text} onChange={onChange} label={field.label} />;
    case "client_info":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {CLIENT_INFO.map((key, i) => (
            <label key={key} className="flex flex-col gap-1 text-xs text-muted">{t(`clinic.info.${key}`)}
              <input type={key === "birthday" ? "date" : key === "phone" ? "tel" : "text"} value={list[i] ?? ""} maxLength={300} onChange={(e) => onChange(CLIENT_INFO.map((_, x) => (x === i ? e.target.value : (list[x] ?? ""))))} className={inputClass} />
            </label>
          ))}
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
        className="aspect-[3/1] w-full max-w-xl touch-none rounded-md border border-rule bg-white"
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
