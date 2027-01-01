"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { clinicPath } from "@/lib/branches/ids";
import type { ClinicOptions } from "@/lib/clinic/options";
import { CopyLine } from "../../../_ui/CopyLine";
import { CountInput } from "../../../_ui/fields";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { PictureField, type Picture } from "../../../_ui/PictureField";

const PRESETS = ["#6d4bc4", "#2f62d9", "#0f766e", "#2f6f4e", "#b0476b", "#a8552b", "#374151"];

export function DesignForm({ clinic, site, address, logo }: { clinic: string | null; site: ClinicOptions["site"]; address: string; logo: Picture | null }) {
  const t = useTranslations();
  const [size, setSize] = useState({ width: 100, height: 800 });
  const link = `${address}${clinicPath("/book", clinic)}`;
  return (
    <OptionForm section="site" initial={site}>
      {(value, set) => (
        <>
          <Panel title={t("clinic.site.looks")}>
            <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
              <PictureField kind="logo" pictures={logo ? [logo] : []} label={t("clinic.picture.logo")} hint={t("clinic.picture.logoHint")} />
              <fieldset>
                <legend className="mb-1.5 text-xs text-muted">{t("clinic.site.color")}</legend>
                <div className="flex flex-wrap items-center gap-2">
                  {PRESETS.map((c) => <button key={c} type="button" aria-label={c} aria-pressed={value.color === c} onClick={() => set({ color: c })} style={{ background: c }} className={`h-9 w-9 rounded-full pointer-coarse:h-11 pointer-coarse:w-11 ${value.color === c ? "ring-2 ring-foreground ring-offset-2 ring-offset-surface" : ""}`} />)}
                  <input type="color" value={value.color} aria-label={t("clinic.site.ownColor")} onChange={(e) => set({ color: e.target.value })} className="h-11 w-14 cursor-pointer rounded border border-field bg-surface p-1 pointer-fine:h-9" />
                  <span aria-hidden="true" className="ml-1 inline-flex min-h-9 items-center rounded px-4 text-sm font-medium text-white" style={{ background: value.color }}>{t("clinic.public.next")}</span>
                </div>
              </fieldset>
              <Field label={t("clinic.site.welcome")}><textarea rows={2} value={value.welcome ?? ""} maxLength={500} onChange={(e) => set({ welcome: e.target.value || null })} className={inputClass} /></Field>
            </div>
          </Panel>
          <Panel title={t("clinic.site.link")}>
            <div className="flex flex-col gap-4 px-5 pb-5">
              <p className="text-sm">{t("clinic.site.linkHint")}</p>
              <CopyLine label={t("clinic.site.link")} value={link} />
              <Field label={t("clinic.site.address")} hint={t("clinic.site.addressHint")}><input type="url" inputMode="url" value={value.address ?? ""} maxLength={300} placeholder="https://" onChange={(e) => set({ address: e.target.value.trim() || null })} className={inputClass} /></Field>
              <Field label={t("clinic.public.pagePassword")} hint={t("clinic.site.passwordHint")}><input value={value.password ?? ""} maxLength={60} autoComplete="off" onChange={(e) => set({ password: e.target.value || null })} className={inputClass} /></Field>
              <Field label={t("clinic.site.analytics")} hint={t("clinic.site.analyticsHint")}><input value={value.analyticsId ?? ""} maxLength={20} placeholder="G-" onChange={(e) => set({ analyticsId: e.target.value.trim().toUpperCase() || null })} className={inputClass} /></Field>
            </div>
          </Panel>
          <Panel title={t("clinic.site.plugin")}>
            <div className="flex flex-col gap-3 px-5 pb-5">
              <p className="text-sm">{t("clinic.site.pluginHint")}</p>
              <div className="grid max-w-xs grid-cols-2 gap-4">
                <Field label={t("clinic.site.width")}><CountInput value={size.width} min={1} max={100} label={t("clinic.site.width")} onChange={(width) => setSize({ ...size, width })} /></Field>
                <Field label={t("clinic.site.height")}><CountInput value={size.height} min={1} max={3000} label={t("clinic.site.height")} onChange={(height) => setSize({ ...size, height })} /></Field>
              </div>
              <CopyLine rows={3} label={t("clinic.site.plugin")} value={`<iframe src="${link}" width="${size.width}%" height="${size.height}" style="border:0" title="Booking"></iframe>`} />
            </div>
          </Panel>
        </>
      )}
    </OptionForm>
  );
}
