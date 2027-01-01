"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { WeekHours } from "@/lib/clinic/enums";
import { clinicPath } from "@/lib/branches/ids";
import type { ClinicOptions } from "@/lib/clinic/options";
import { CopyLine } from "../../../_ui/CopyLine";
import { Check, WeekHoursField } from "../../../_ui/fields";
import { plain } from "../../../_ui/styles";
import { TickList, type Named } from "../../../_ui/pickers";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";

const SECTIONS = ["booking", "services", "team", "gallery", "reviews", "contact"] as const;

export function WebsiteSettings({ clinic, initial, services, address }: { clinic: string | null; initial: ClinicOptions["website"]; services: Named[]; address: string | null }) {
  const t = useTranslations();
  const page = clinicPath("/book/home", clinic);
  return (
    <OptionForm section="website" initial={initial}>
      {(value, set) => (
        <Panel title={t("clinic.web.settings")}>
          <div className="flex flex-col gap-3.5 px-5 pt-1 pb-5">
          <p className="text-sm">{t("clinic.web.intro")}</p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Check checked={value.published} onChange={(published) => set({ published })}>{t("clinic.web.published")}</Check>
            <Link href={page} target="_blank" className={plain}>{t("clinic.web.see")}</Link>
          </div>
          {address && <CopyLine label={t("clinic.web.address")} value={`${address}${page}`} />}
          <Field label={t("clinic.web.headline")}><input value={value.headline ?? ""} maxLength={120} onChange={(e) => set({ headline: e.target.value || null })} className={inputClass} /></Field>
          <Field label={t("clinic.web.about")}><textarea rows={5} value={value.about ?? ""} maxLength={3000} onChange={(e) => set({ about: e.target.value || null })} className={inputClass} /></Field>
          <Field label={t("clinic.web.font")}>
            <select value={value.font} onChange={(e) => set({ font: e.target.value as typeof value.font })} className={inputClass}>{(["modern", "classic", "rounded"] as const).map((f) => <option key={f} value={f}>{t(`clinic.web.fonts.${f}`)}</option>)}</select>
          </Field>
          <fieldset>
            <legend className="mb-1 text-xs text-muted">{t("clinic.web.sections")}</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2">{SECTIONS.map((s) => <Check key={s} checked={value[s]} onChange={(on) => set({ [s]: on })}>{t(`clinic.web.section.${s}`)}</Check>)}</div>
          </fieldset>
          {value.services && (
            <div>
              <p className="mb-1 text-xs text-muted">{t("clinic.web.whichServices")}</p>
              <TickList label={t("clinic.web.whichServices")} options={services} value={value.serviceIds} onChange={(ids) => set({ serviceIds: ids.slice(0, 4) })} />
            </div>
          )}
          {value.reviews && (
            <div>
              <p className="mb-2 text-sm text-muted">{t("clinic.web.reviewsHint")} <Link href="/clinic/reviews" className="font-medium text-accent underline">{t("clinic.nav.reviews")}</Link></p>
              {address && <CopyLine rows={2} label={t("clinic.web.reviewsPlugin")} value={`<iframe src="${address}${clinicPath("/book/reviews", clinic)}" width="100%" height="600" style="border:0" title="Reviews"></iframe>`} />}
            </div>
          )}
          {value.contact && (
            <>
              <div><p className="mb-1.5 text-xs text-muted">{t("clinic.web.hours")}</p><WeekHoursField value={value.hours as WeekHours} onChange={(hours) => set({ hours: hours as typeof value.hours })} /></div>
              <Field label={t("clinic.web.mapUrl")} hint={t("clinic.web.mapHint")}><input type="url" value={value.mapUrl ?? ""} maxLength={300} placeholder="https://" onChange={(e) => set({ mapUrl: e.target.value.trim() || null })} className={inputClass} /></Field>
              <Field label="Instagram"><input value={value.instagram ?? ""} maxLength={31} placeholder="@" onChange={(e) => set({ instagram: e.target.value.trim() || null })} className={inputClass} /></Field>
            </>
          )}
          <Field label={t("clinic.web.seoTitle")} hint={t("clinic.web.seoHint")}><input value={value.seoTitle ?? ""} maxLength={70} onChange={(e) => set({ seoTitle: e.target.value || null })} className={inputClass} /></Field>
          <Field label={t("clinic.web.seoDescription")}><textarea rows={2} value={value.seoDescription ?? ""} maxLength={160} onChange={(e) => set({ seoDescription: e.target.value || null })} className={inputClass} /></Field>
          </div>
        </Panel>
      )}
    </OptionForm>
  );
}
