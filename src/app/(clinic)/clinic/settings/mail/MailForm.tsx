"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { SettingsInput } from "@/lib/dal/settings";
import { changeSettingsAction, testMailAction } from "../../setup-actions";
import type { Result } from "../../result";
import { CountInput, Switch, TimeSelect } from "../../../_ui/fields";
import { SaveLine } from "../../../_ui/OptionForm";
import { Panel, Refusal } from "../../../_ui/parts";
import { outline } from "../../../_ui/styles";

type Mail = {
  smtpHost: string; smtpPort: number; smtpUser: string; smtpPassword: string; smtpFrom: string; smtpSecure: boolean; digestEnabled: boolean; digestEmail: string; digestHour: number;
};

/** The one mail server, for the clinic's messages and the pharmacy's morning email. */
export function MailForm({ initial, stored }: { initial: Mail; stored: boolean }) {
  const t = useTranslations();
  const [form, setForm] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [test, setTest] = useState<Result<string | null> | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<Mail>) => { setForm((f) => ({ ...f, ...change })); setDirty(true); setTest(null); };
  const text = (key: "smtpHost" | "smtpUser" | "smtpFrom" | "digestEmail", placeholder?: string, type = "text") => (
    <input type={type} value={form[key]} maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={placeholder} onChange={(e) => set({ [key]: e.target.value })} className={inputClass} />
  );
  return (
    <>
      <Panel title={t("clinic.settings.item.mail")}>
        <div className="flex flex-col gap-3.5 px-5 pb-5">
          <p className="text-sm">{t("clinic.settings.mailHint")}</p>
          <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
            <Field label={t("settings.smtpHost")} hint={t("settings.smtpHostHint")}>{text("smtpHost", "smtp.gmail.com")}</Field>
            <Field label={t("settings.smtpPort")}><CountInput value={form.smtpPort} min={1} max={65535} label={t("settings.smtpPort")} onChange={(smtpPort) => set({ smtpPort })} /></Field>
            <Field label={t("settings.smtpUser")}>{text("smtpUser")}</Field>
            <Field label={t("settings.smtpPassword")} hint={t(stored ? "settings.smtpPasswordStored" : "settings.smtpPasswordHint")}>
              <input type="password" value={form.smtpPassword} maxLength={500} autoComplete="new-password" placeholder={stored ? "••••••••" : ""} onChange={(e) => set({ smtpPassword: e.target.value })} className={inputClass} />
            </Field>
            <Field label={t("settings.smtpFrom")} hint={t("settings.smtpFromHint")}>{text("smtpFrom", "Klinik <klinik@example.com>")}</Field>
          </div>
          <Switch on={form.smtpSecure} onChange={(smtpSecure) => set({ smtpSecure })}><span className="font-medium">{t("settings.smtpSecure")}</span><span className="block text-muted">{t("settings.smtpSecureHint")}</span></Switch>
          <div className="flex flex-wrap items-center gap-3 border-t border-rule pt-3.5">
            <button type="button" className={outline} disabled={busy || dirty} onClick={() => start(async () => setTest(await testMailAction()))}>{t(busy ? "common.loading" : "settings.mailTestRun")}</button>
            <span className="min-w-0 flex-1 basis-56 text-sm text-muted">{t("settings.mailTestHint")}</span>
          </div>
          {test && (test.ok
            ? <Alert tone={test.data == null ? "notice" : "critical"}>{test.data == null ? t("settings.mailOk") : `${t("settings.mailFailed")} ${test.data}`}</Alert>
            : <Refusal failure={test} />)}
        </div>
      </Panel>
      <Panel title={t("settings.digest")}>
        <div className="flex flex-col gap-3.5 px-5 pb-5">
          <p className="text-sm">{t("settings.digestHint")}</p>
          <Switch on={form.digestEnabled} onChange={(digestEnabled) => set({ digestEnabled })}><span className="font-medium">{t("settings.digestEnabled")}</span><span className="block text-muted">{t("settings.digestEnabledHint")}</span></Switch>
          {form.digestEnabled && (
            <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
              <Field label={t("settings.digestEmail")} required>{text("digestEmail", undefined, "email")}</Field>
              <Field label={t("settings.digestHour")} hint={t("settings.digestHourHint")}><TimeSelect value={form.digestHour * 60} step={60} to={1380} label={t("settings.digestHour")} onChange={(minute) => set({ digestHour: Math.floor(minute / 60) })} /></Field>
            </div>
          )}
        </div>
      </Panel>
      <SaveLine dirty={dirty} save={() => changeSettingsAction(form satisfies Partial<SettingsInput>)} onSaved={() => { setForm((f) => ({ ...f, smtpPassword: "" })); setDirty(false); }} />
    </>
  );
}
