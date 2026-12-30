"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { ClinicOptions } from "@/lib/clinic/options";
import { addKioskAction, becomeKioskAction, endKioskAction } from "../../actions";
import type { Failure } from "../../result";
import { CopyLine } from "../../../_ui/CopyLine";
import { Check } from "../../../_ui/fields";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { danger, outline, primary } from "../../../_ui/styles";
import { TickList, type Named } from "../../../_ui/pickers";
import { OptionForm } from "../../../_ui/OptionForm";

/** Which tablets may check clients in. Each holds its own key, so one can be switched off alone. */
export function KioskDevices({ rows, address }: { rows: Array<{ id: string; name: string; seen: string | null }>; address: string | null }) {
  const t = useTranslations();
  const [name, setName] = useState(t("clinic.kiosk.defaultName"));
  const [link, setLink] = useState<string | null>(null);
  const [turning, setTurning] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <Panel title={t("clinic.kiosk.devices")}>
      <div className="flex flex-col gap-3 px-5 pt-1 pb-5">
        <p className="text-sm text-muted">{t("clinic.kiosk.intro")}</p>
        {rows.length > 0 && (
          <ul className="divide-y divide-rule rounded border border-line">
            {rows.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span><span className="block font-medium">{k.name}</span><span className="text-muted">{k.seen ? t("clinic.kiosk.seen", { when: k.seen }) : t("clinic.kiosk.neverSeen")}</span></span>
                <button type="button" className={danger} disabled={busy} onClick={() => start(async () => { const r = await endKioskAction(k.id); setFailure(r.ok ? null : r); })}>{t("clinic.kiosk.switchOff")}</button>
              </li>
            ))}
          </ul>
        )}
        <Field label={t("clinic.kiosk.name")}><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={inputClass} /></Field>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primary} disabled={busy || !name.trim()} onClick={() => setTurning(true)}>{t("clinic.kiosk.useThis")}</button>
          <button type="button" className={outline} disabled={busy || !name.trim()} onClick={() => start(async () => { const r = await addKioskAction(name); setFailure(r.ok ? null : r); if (r.ok) setLink(`${address ?? window.location.origin}/book/kiosk/start/${r.data.token}`); })}>{t("clinic.kiosk.makeLink")}</button>
        </div>
        {link && <div className="rounded-md bg-accent-soft p-3"><p className="mb-2 text-sm">{t("clinic.kiosk.linkHint")}</p><CopyLine label={t("clinic.kiosk.makeLink")} value={link} rows={2} /></div>}
        <Refusal failure={failure} />
      </div>
      {turning && (
        <Dialog
          title={t("clinic.kiosk.useThis")} onClose={() => setTurning(false)}
          footer={<><button type="button" className={outline} onClick={() => setTurning(false)}>{t("common.cancel")}</button><button type="button" className={primary} disabled={busy} onClick={() => start(async () => { const r = await becomeKioskAction(name); if (r && !r.ok) { setFailure(r); setTurning(false); } })}>{t("clinic.kiosk.turnInto")}</button></>}
        >
          <p className="text-sm">{t("clinic.kiosk.signsOut")}</p>
        </Dialog>
      )}
    </Panel>
  );
}

export function KioskSettings({ initial, categories }: { initial: ClinicOptions["kiosk"]; categories: Named[] }) {
  const t = useTranslations();
  return (
    <OptionForm section="kiosk" initial={initial}>
      {(value, set) => (
        <Panel title={t("clinic.kiosk.looks")}>
          <div className="flex flex-col gap-3.5 px-5 pt-1 pb-5">
          <Field label={t("clinic.site.welcome")}><input value={value.welcome ?? ""} maxLength={200} onChange={(e) => set({ welcome: e.target.value || null })} className={inputClass} /></Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("clinic.kiosk.mode")}><select value={value.dark ? "dark" : "light"} onChange={(e) => set({ dark: e.target.value === "dark" })} className={inputClass}><option value="light">{t("clinic.kiosk.light")}</option><option value="dark">{t("clinic.kiosk.dark")}</option></select></Field>
            <Field label={t("clinic.site.color")}><input type="color" value={value.color} onChange={(e) => set({ color: e.target.value })} className="h-11 w-16 cursor-pointer rounded border border-line bg-surface p-1" /></Field>
            <Field label={t("clinic.kiosk.walkIns")}><select value={value.walkIns} onChange={(e) => set({ walkIns: e.target.value as typeof value.walkIns })} className={inputClass}>{(["book", "waitlist", "off"] as const).map((w) => <option key={w} value={w}>{t(`clinic.kiosk.walkIn.${w}`)}</option>)}</select></Field>
            <Field label={t("clinic.client.email")}><select value={value.email} onChange={(e) => set({ email: e.target.value as typeof value.email })} className={inputClass}>{(["no", "ask", "require"] as const).map((w) => <option key={w} value={w}>{t(`clinic.kiosk.askEmail.${w}`)}</option>)}</select></Field>
          </div>
          <div>
            <Check checked={value.chooseEmployee} onChange={(chooseEmployee) => set({ chooseEmployee })}>{t("clinic.kiosk.chooseEmployee")}</Check>
            <Check checked={value.photos} disabled={!value.chooseEmployee} onChange={(photos) => set({ photos })}>{t("clinic.site.showPhotos")}</Check>
            <Check checked={value.descriptions} onChange={(descriptions) => set({ descriptions })}>{t("clinic.kiosk.descriptions")}</Check>
            <Check checked={value.prices} onChange={(prices) => set({ prices })}>{t("clinic.settings.onlineShowPrices")}</Check>
            <Check checked={value.categoryIds != null} onChange={(on) => set({ categoryIds: on ? categories.map((c) => c.id) : null })}>{t("clinic.kiosk.someCategories")}</Check>
          </div>
          {value.categoryIds && <TickList label={t("clinic.kiosk.someCategories")} options={categories} value={value.categoryIds} onChange={(categoryIds) => set({ categoryIds })} />}
          </div>
        </Panel>
      )}
    </OptionForm>
  );
}
