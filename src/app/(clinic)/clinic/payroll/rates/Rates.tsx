"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { PayRules } from "@/lib/clinic/payroll";
import { removeProfileAction, savePayExceptionsAction, saveProfileAction } from "../../actions";
import type { Failure } from "../../result";
import { Icon } from "../../../_ui/icons";
import { SaveLine } from "../../../_ui/OptionForm";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { danger, iconButton, neutral, plain, primary } from "../../../_ui/styles";
import type { Named } from "../../../_ui/pickers";
import { ExceptionFields, NO_RULE, RuleFields, type Exception } from "../RateFields";

type Profile = PayRules & { id: string; name: string };

export function Profiles({ profiles }: { profiles: Profile[] }) {
  const t = useTranslations();
  const [open, setOpen] = useState<Profile | "new" | null>(null);
  return (
    <Panel title={t("clinic.payroll.profiles")} actions={<button type="button" className={plain} onClick={() => setOpen("new")}><Icon name="plus" size={18} /> {t("clinic.payroll.newProfile")}</button>}>
      <p className="px-5 pb-2 text-sm">{t("clinic.payroll.profilesHint")}</p>
      <ul className="border-t border-rule">
        {profiles.map((p) => <li key={p.id} className="flex min-h-12 items-center justify-between gap-3 border-b border-rule pr-3 pl-5 text-sm last:border-b-0"><span className="font-medium">{p.name}</span><button type="button" className={iconButton} aria-label={t("clinic.settings.editNamed", { name: p.name })} onClick={() => setOpen(p)}><Icon name="edit" size={18} /></button></li>)}
        {profiles.length === 0 && <li className="p-5 text-center text-sm text-muted italic">{t("clinic.payroll.noProfiles")}</li>}
      </ul>
      {open && <ProfileDialog profile={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </Panel>
  );
}

function ProfileDialog({ profile, onClose }: { profile: Profile | null; onClose: () => void }) {
  const t = useTranslations();
  const [form, setForm] = useState(profile ?? { name: "", service: NO_RULE, product: NO_RULE, packageSale: NO_RULE });
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (act: () => Promise<{ ok: true } | Failure>) => start(async () => { const r = await act(); if (r.ok) onClose(); else setFailure(r); });
  return (
    <Dialog
      title={profile?.name ?? t("clinic.payroll.newProfile")} onClose={onClose} wide
      footer={
        <>
          {profile && <button type="button" className={`${danger} mr-auto`} disabled={busy} onClick={() => run(() => removeProfileAction(profile.id))}>{t("clinic.level.archive")}</button>}
          <button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className={primary} disabled={busy || !form.name.trim()} onClick={() => run(() => saveProfileAction({ ...form, id: profile?.id }))}>{t("common.save")}</button>
        </>
      }
    >
      <div className="flex flex-col gap-4 p-5">
        <Refusal failure={failure} />
        <Field label={t("clinic.payroll.profileName")} required><input value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} /></Field>
        <RuleFields value={form} onChange={(change) => setForm({ ...form, ...change })} />
      </div>
    </Dialog>
  );
}

export function GeneralExceptions({ initial, services }: { initial: Exception[]; services: Named[] }) {
  const t = useTranslations();
  const [list, setList] = useState(initial);
  const [dirty, setDirty] = useState(false);
  return (
    <>
      <Panel title={t("clinic.payroll.general")}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          <p className="text-sm">{t("clinic.payroll.generalHint")}</p>
          <ExceptionFields list={list} services={services} onChange={(next) => { setList(next); setDirty(true); }} />
        </div>
      </Panel>
      <SaveLine dirty={dirty} save={() => savePayExceptionsAction(list.map(({ serviceId, itemId, percent, value }) => ({ serviceId, itemId, percent, value })))} onSaved={() => setDirty(false)} />
    </>
  );
}
