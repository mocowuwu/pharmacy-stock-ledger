"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { saveBusinessAction } from "../../actions";
import { SaveLine } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { plain } from "../../../_ui/styles";

type Business = { businessName: string; businessPhone: string; businessAddress: string };

/** Who messages and receipts come from. The same business as the pharmacy's, so it is changed in both at once. */
export function CompanyForm({ initial, mayEdit, mail, timezone, site }: { initial: Business; mayEdit: boolean; mail: string | null; timezone: string; site: string | null }) {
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
            {shown(t("clinic.settings.businessEmail"), mail, "/settings", mayEdit)}
            {shown(t("clinic.settings.websiteUrl"), site, "/clinic/online/design", true)}
            {shown(t("clinic.settings.timezone"), timezone, "/settings", mayEdit)}
          </div>
          {!mayEdit && <p className="mt-3 text-sm text-muted">{t("clinic.settings.companyOwner")}</p>}
        </div>
      </Panel>
      {mayEdit && <SaveLine dirty={dirty} save={() => saveBusinessAction(form)} onSaved={() => setDirty(false)} />}
    </>
  );
}
