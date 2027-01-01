"use client";

import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { ClinicOptions } from "@/lib/clinic/options";
import { CountInput, Switch, YesNo } from "../../../_ui/fields";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { Words } from "../messages/Words";

export function ReviewSettings({ initial, usual, mail, site, color }: { initial: ClinicOptions["reviews"]; usual: { subject: string; body: string }; mail: boolean; site: boolean; color: string }) {
  const t = useTranslations();
  return (
    <OptionForm section="reviews" initial={initial}>
      {(value, set) => (
        <>
          <Panel title={t("clinic.review.settings")}>
            <div className="flex flex-col gap-3 px-5 pb-5">
              <YesNo green on={value.enabled} onChange={(enabled) => set({ enabled })}>{t("clinic.review.ask")}</YesNo>
              {!site && <p className="text-sm text-warning-ink">{t("clinic.message.needsSite")}</p>}
              <div className="flex flex-wrap gap-x-8">
                <Switch green on={value.email} disabled={!mail && !value.email} onChange={(email) => set({ email })}>{t("clinic.message.emailShort")}</Switch>
                <Switch green on={value.whatsapp} onChange={(whatsapp) => set({ whatsapp })}>WhatsApp</Switch>
              </div>
              <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
                <Field label={t("clinic.review.after")}><CountInput value={value.afterDays} max={90} label={t("clinic.review.after")} onChange={(afterDays) => set({ afterDays })} /></Field>
                <Field label={t("clinic.review.every")} hint={t("clinic.review.everyHint")}><CountInput value={value.everyDays} min={1} max={730} label={t("clinic.review.every")} onChange={(everyDays) => set({ everyDays })} /></Field>
              </div>
              <Words label={t("clinic.message.template")} words={value} usual={usual} email={value.email} color={color} blanks={["client", "clinic", "employee", "services", "date", "link"]} onChange={set} />
            </div>
          </Panel>
          <Panel title="Google">
            <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-2">
              <Field label={t("clinic.review.google")} hint={t("clinic.review.googleHint")}>
                <input type="url" inputMode="url" value={value.googleUrl ?? ""} placeholder="https://g.page/r/…/review" className={inputClass} onChange={(e) => set({ googleUrl: e.target.value.trim() || null })} />
              </Field>
              <Field label={t("clinic.review.googleFrom")} hint={t("clinic.review.googleFromHint")}>
                <select value={value.googleFrom} className={inputClass} onChange={(e) => set({ googleFrom: Number(e.target.value) })}>
                  {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 1 ? t("clinic.review.everybody") : t("clinic.review.starsUp", { n })}</option>)}
                </select>
              </Field>
            </div>
          </Panel>
        </>
      )}
    </OptionForm>
  );
}
