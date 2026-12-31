"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { changeSettingsAction } from "../../setup-actions";
import { SaveLine } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { plain } from "../../../_ui/styles";

type Business = { businessName: string; businessTagline: string; businessPhone: string; businessAddress: string; licenceNumber: string; npwp: string; timezone: string };
type Zones = { home: Array<{ zone: string; name: string }>; other: string[] };

/** Who messages and receipts come from. The same business as the pharmacy's, so it is changed in both at once. */
export function CompanyForm({ initial, mayEdit, mail, site, zones, machineZone }: { initial: Business; mayEdit: boolean; mail: string | null; site: string | null; zones: Zones; machineZone: string }) {
  const t = useTranslations();
  const [form, setForm] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const text = (key: keyof Business, max: number, type = "text") => (
    <input type={type} value={form[key]} maxLength={max} disabled={!mayEdit} onChange={(e) => { setForm({ ...form, [key]: e.target.value }); setDirty(true); }} className={inputClass} />
  );
  const shown = (label: string, value: string | null, href: string, may: boolean) => (
    <div className="min-w-0 text-sm">
      <p className="text-xs text-muted">{label}</p>
      <p className="flex flex-wrap items-center gap-x-1"><span className="min-w-0 break-words">{value ?? t("clinic.settings.notSet")}</span>{may && <Link href={href} className={plain}>{t("common.edit")}</Link>}</p>
    </div>
  );
  return (
    <>
      <Panel title={t("clinic.settings.item.company")}>
        <div className="px-5 pb-5">
          <p className="mb-3 text-sm">{t("clinic.settings.companyHint")}</p>
          <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
            <Field label={t("clinic.settings.businessName")}>{text("businessName", 120)}</Field>
            <Field label={t("clinic.settings.businessPhone")}>{text("businessPhone", 40, "tel")}</Field>
            <div className="sm:col-span-2"><Field label={t("clinic.settings.businessAddress")}>{text("businessAddress", 300)}</Field></div>
            <div className="sm:col-span-2"><Field label={t("settings.businessTagline")} hint={t("settings.businessTaglineHint")}>{text("businessTagline", 200)}</Field></div>
            <Field label={t("settings.licence")} hint={t("settings.licenceHint")}>{text("licenceNumber", 80)}</Field>
            <Field label={t("settings.npwp")} hint={t("settings.npwpHint")}>{text("npwp", 40)}</Field>
            <Field label={t("clinic.settings.timezone")} hint={machineZone === form.timezone ? t("settings.timezoneHint") : t("settings.timezoneMismatch", { zone: machineZone })}>
              <select value={form.timezone} disabled={!mayEdit} onChange={(e) => { setForm({ ...form, timezone: e.target.value }); setDirty(true); }} className={inputClass}>
                <optgroup label="Indonesia">{zones.home.map((z) => <option key={z.zone} value={z.zone}>{z.name}</option>)}</optgroup>
                <optgroup label={t("settings.timezoneOther")}>{zones.other.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</optgroup>
              </select>
            </Field>
            {shown(t("clinic.settings.businessEmail"), mail, "/clinic/settings/mail", mayEdit)}
            {shown(t("clinic.settings.websiteUrl"), site, "/clinic/online/design", true)}
          </div>
          {!mayEdit && <p className="mt-3 text-sm text-muted">{t("clinic.settings.companyOwner")}</p>}
        </div>
      </Panel>
      {mayEdit && <SaveLine dirty={dirty} save={() => changeSettingsAction(form)} onSaved={() => setDirty(false)} />}
    </>
  );
}
