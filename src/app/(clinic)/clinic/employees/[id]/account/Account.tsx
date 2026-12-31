"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import { accountStatusAction, resetPasswordAction, saveAccountAction, signOutEverywhereAction } from "../../../setup-actions";
import type { Failure, Result } from "../../../result";
import { CopyLine } from "../../../../_ui/CopyLine";
import { Check } from "../../../../_ui/fields";
import { SaveLine } from "../../../../_ui/OptionForm";
import { Dialog, Panel, Refusal } from "../../../../_ui/parts";
import { danger, neutral, outline, primary } from "../../../../_ui/styles";

type Person = { fullName: string; username: string; locale: "id" | "en"; isPharmacist: boolean; sipaNumber: string; straNumber: string };

export function Account({ id, initial, notes, signedIn, lastLogin, suspended, mayEdit, maySuspend }: {
  id: string; initial: Person; notes: string[]; signedIn: number; lastLogin: string | null; suspended: boolean; mayEdit: boolean; maySuspend: boolean;
}) {
  const t = useTranslations();
  const [form, setForm] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState<"reset" | "suspend" | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<Person>) => { setForm((f) => ({ ...f, ...change })); setDirty(true); };
  const run = <T,>(action: () => Promise<Result<T>>, then?: (data: T) => void) =>
    start(async () => {
      const r = await action();
      setFailure(r.ok ? null : r);
      if (r.ok) { setAsking(null); then?.(r.data); }
    });
  const row = "flex flex-wrap items-center justify-between gap-3 px-5 pt-1 pb-5";
  return (
    <>
      {notes.length > 0 && <Alert tone="notice">{notes.join(" · ")}</Alert>}
      {!mayEdit && <Alert tone="notice">{t("errors.owner_only")}</Alert>}
      {!asking && <Refusal failure={failure} />}
      <Panel title={t("clinic.employee.accountInfo")}>
        <fieldset disabled={!mayEdit} className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-2">
          <Field label={t("users.fullName")} hint={t("users.fullNameHint")} required><input value={form.fullName} maxLength={120} onChange={(e) => set({ fullName: e.target.value })} className={inputClass} /></Field>
          <Field label={t("users.username")} hint={t("users.usernameHint")} required>
            <input value={form.username} maxLength={40} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => set({ username: e.target.value })} className={inputClass} />
          </Field>
          <Field label={t("users.locale")}>
            <select value={form.locale} onChange={(e) => set({ locale: e.target.value === "en" ? "en" : "id" })} className={inputClass}>
              <option value="id">Bahasa Indonesia</option>
              <option value="en">English</option>
            </select>
          </Field>
          <div className="self-end">
            <Check checked={form.isPharmacist} onChange={(isPharmacist) => set({ isPharmacist })}>{t("users.pharmacist")}</Check>
          </div>
          {form.isPharmacist && (
            <>
              <Field label={t("users.sipa")} hint={t("users.pharmacistHint")}><input value={form.sipaNumber} maxLength={60} onChange={(e) => set({ sipaNumber: e.target.value })} className={inputClass} /></Field>
              <Field label={t("users.stra")}><input value={form.straNumber} maxLength={60} onChange={(e) => set({ straNumber: e.target.value })} className={inputClass} /></Field>
            </>
          )}
        </fieldset>
      </Panel>
      {mayEdit && (
        <Panel title={t("users.resetPassword")}>
          <div className={row}>
            <p className="min-w-0 flex-1 basis-64 text-sm">{t("users.resetHint")}</p>
            <button type="button" className={outline} onClick={() => { setFailure(null); setAsking("reset"); }}>{t("users.resetPassword")}</button>
          </div>
        </Panel>
      )}
      <Panel title={t("users.status")}>
        <div className={row}>
          <p className="min-w-0 flex-1 basis-64 text-sm">
            {t(suspended ? "users.suspended" : "users.active")} · {t("users.activeSessions", { count: signedIn })}
            <span className="block text-muted">{t("users.lastLogin")}: {lastLogin ?? t("users.never")}</span>
          </p>
          {mayEdit && signedIn > 0 && <button type="button" className={outline} disabled={busy} onClick={() => run(() => signOutEverywhereAction(id))}>{t("users.revokeSessions")}</button>}
          {suspended
            ? <button type="button" className={primary} disabled={busy} onClick={() => run(() => accountStatusAction(id, true))}>{t("users.reactivate")}</button>
            : maySuspend && <button type="button" className={danger} disabled={busy} onClick={() => { setFailure(null); setAsking("suspend"); }}>{t("users.suspend")}</button>}
        </div>
      </Panel>
      {mayEdit && <SaveLine dirty={dirty} disabled={!form.fullName.trim() || !form.username.trim()} save={() => saveAccountAction(id, form)} onSaved={() => setDirty(false)} />}
      {asking && (
        <Dialog
          title={t(asking === "reset" ? "users.resetPassword" : "users.suspend")} onClose={() => setAsking(null)}
          footer={
            <>
              <button type="button" className={neutral} onClick={() => setAsking(null)}>{t("common.cancel")}</button>
              {asking === "reset"
                ? <button type="button" className={primary} disabled={busy} onClick={() => run(() => resetPasswordAction(id), (r) => setPassword(r.temporaryPassword))}>{t("users.resetConfirm")}</button>
                : <button type="button" className={danger} disabled={busy} onClick={() => run(() => accountStatusAction(id, false))}>{t("users.suspend")}</button>}
            </>
          }
        >
          <p className="text-sm"><b>{initial.fullName}</b> (@{initial.username}). {t(asking === "reset" ? "users.resetHint" : "users.suspendHint")}</p>
          <Refusal failure={failure} />
        </Dialog>
      )}
      {password && (
        <Dialog
          title={t("users.passwordTitle", { username: initial.username })} onClose={() => setPassword(null)}
          footer={<button type="button" className={primary} onClick={() => setPassword(null)}>{t("users.passwordDone")}</button>}
        >
          <div className="flex flex-col gap-3 text-sm"><p>{t("users.passwordBody", { name: initial.fullName })}</p><CopyLine label={t("users.passwordTitle", { username: initial.username })} value={password} /></div>
        </Dialog>
      )}
    </>
  );
}
