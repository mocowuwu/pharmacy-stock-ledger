"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import type { ClinicSettingsInput } from "@/lib/clinic/catalogue";
import type { ClinicOptions } from "@/lib/clinic/options";
import { saveOptionAction, saveSettingsAction } from "../actions";
import { Check, CountInput, Radios, Switch } from "../../_ui/fields";
import { Icon, type IconName } from "../../_ui/icons";
import { SaveLine } from "../../_ui/OptionForm";
import { Panel } from "../../_ui/parts";
import { outline } from "../../_ui/styles";

type Settings = Required<ClinicSettingsInput>;
type Site = ClinicOptions["site"];
const PARTS = ["appointments", "display", "notifications"] as const;

/** One setting: its icon, its name with the switch beside it, and what it does. */
function Row({ icon, title, on, onChange, disabled, hint, children }: { icon: IconName; title: string; on?: boolean; onChange?: (on: boolean) => void; disabled?: boolean; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex gap-3 px-5 py-2.5">
      <Icon name={icon} size={20} className="mt-2 shrink-0 text-accent pointer-coarse:mt-3" />
      <div className="min-w-0 flex-1 text-sm">
        {onChange
          ? <span className="flex flex-row-reverse items-center justify-end gap-3"><Switch green on={on ?? false} onChange={onChange} disabled={disabled}><span className="sr-only">{title}</span></Switch><span aria-hidden="true" className="font-medium">{title}</span></span>
          : <p className="flex min-h-9 items-center font-medium">{title}</p>}
        {hint && <p className="text-muted">{hint}</p>}
        {children && <div className="mt-1.5">{children}</div>}
      </div>
    </div>
  );
}

export function OnlineForm({ settings, site, mail }: { settings: Settings; site: Site; mail: boolean }) {
  const t = useTranslations();
  const [book, setBook] = useState(settings);
  const [page, setPage] = useState(site);
  const [dirty, setDirty] = useState({ book: false, page: false });
  const put = (change: Partial<Settings>) => { setBook({ ...book, ...change }); setDirty({ ...dirty, book: true }); };
  const set = (change: Partial<Site>) => { setPage({ ...page, ...change }); setDirty({ ...dirty, page: true }); };
  const save = async () => {
    if (dirty.book) { const r = await saveSettingsAction(book); if (!r.ok) return r; setDirty({ book: false, page: dirty.page }); }
    return dirty.page ? saveOptionAction("site", page) : { ok: true as const };
  };
  const heading = (key: string) => <h3 className="px-5 pt-3 text-xs font-medium tracking-wide text-muted uppercase">{t(`clinic.site.heading.${key}`)}</h3>;
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-5 p-3 sm:px-5 sm:py-6 md:flex-row md:items-start">
      <nav aria-label={t("clinic.site.settings")} className="top-20 flex shrink-0 overflow-x-auto md:sticky md:w-48 md:flex-col">
        {PARTS.map((part) => <a key={part} href={`#${part}`} className="flex min-h-11 items-center px-3.5 text-sm whitespace-nowrap text-muted hover:bg-accent-soft hover:text-accent">{t(`clinic.site.part.${part}`)}</a>)}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-5">
        <div id="appointments" className="scroll-mt-20">
          <Panel title={t("clinic.site.part.appointments")}>
            <Row icon="website" title={t("clinic.settings.onlineEnabled")} on={book.onlineEnabled} onChange={(onlineEnabled) => put({ onlineEnabled })} hint={t("clinic.settings.onlineHint")} />
            {heading("rules")}
            <Row icon="check" title={t("clinic.settings.onlineApproval")} on={book.onlineApproval} onChange={(onlineApproval) => put({ onlineApproval })} hint={t("clinic.site.approvalHint")} />
            <Row icon="pin" title={t("clinic.site.askAddress")} on={page.askAddress} onChange={(askAddress) => set({ askAddress })} hint={t("clinic.site.askAddressHint")} />
            <Row icon="mail" title={t("clinic.site.requireEmail")} on={page.requireEmail} onChange={(requireEmail) => set({ requireEmail })} hint={t("clinic.site.requireEmailHint")} />
            <Row icon="clients" title={t("clinic.site.accounts")} on={page.accounts} onChange={(accounts) => set({ accounts })} hint={t("clinic.site.accountsHint")}>
              <div className="flex flex-wrap items-center gap-x-6">
                <Check checked={page.mayReschedule} onChange={(mayReschedule) => set({ mayReschedule })}>{t("clinic.site.allowMove")}</Check>
                <Check checked={page.mayCancel} onChange={(mayCancel) => set({ mayCancel })}>{t("clinic.site.allowCancel")}</Check>
              </div>
              {(page.mayReschedule || page.mayCancel) && <div className="mt-1.5 max-w-52"><Field label={t("clinic.site.changeHours")}><CountInput value={page.changeHours} max={336} label={t("clinic.site.changeHours")} onChange={(changeHours) => set({ changeHours })} /></Field></div>}
            </Row>
            {heading("time")}
            <Row icon="calendar" title={t("clinic.site.window")} hint={t("clinic.site.windowHint")}>
              <div className="grid max-w-sm grid-cols-2 gap-4">
                <Field label={t("clinic.settings.minNotice")}><CountInput value={book.onlineMinNoticeHours} max={720} label={t("clinic.settings.minNotice")} onChange={(onlineMinNoticeHours) => put({ onlineMinNoticeHours })} /></Field>
                <Field label={t("clinic.settings.maxDays")}><CountInput value={book.onlineMaxDays} max={365} label={t("clinic.settings.maxDays")} onChange={(onlineMaxDays) => put({ onlineMaxDays })} /></Field>
              </div>
            </Row>
            <Row icon="time" title={t("clinic.settings.interval")} hint={t("clinic.site.intervalHint")}>
              <select value={book.onlineIntervalMinutes} aria-label={t("clinic.settings.interval")} onChange={(e) => put({ onlineIntervalMinutes: Number(e.target.value) })} className={inputBase}>
                {[...new Set([10, 15, 20, 30, 60, book.onlineIntervalMinutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{t("clinic.minutes", { n: m })}</option>)}
              </select>
            </Row>
            {heading("policy")}
            <Row icon="shield" title={t("clinic.settings.policy")} hint={t("clinic.settings.policyHint")}>
              <textarea rows={4} maxLength={4000} value={book.onlinePolicy ?? ""} aria-label={t("clinic.settings.policy")} onChange={(e) => put({ onlinePolicy: e.target.value })} className={inputClass} />
            </Row>
            <Row icon="card" title={t("clinic.site.payWords")} hint={t("clinic.site.payWordsHint")}>
              <textarea rows={3} maxLength={1000} value={page.payWords ?? ""} aria-label={t("clinic.site.payWords")} onChange={(e) => set({ payWords: e.target.value || null })} className={inputClass} />
            </Row>
            <Row icon="video" title={t("clinic.site.videoBase")} hint={t("clinic.site.videoHint")}>
              <input type="url" value={page.videoBase ?? ""} maxLength={300} aria-label={t("clinic.site.videoBase")} onChange={(e) => set({ videoBase: e.target.value.trim() || null })} className={inputClass} />
            </Row>
            <div className="h-2" />
          </Panel>
        </div>
        <div id="display" className="scroll-mt-20">
          <Panel title={t("clinic.site.part.display")}>
            <Row icon="group" title={t("clinic.site.employeeOrder")} hint={t("clinic.site.employeeOrderHint")}>
              <Radios inline label={t("clinic.site.employeeOrder")} value={page.employeeOrder} options={[{ value: "site", label: t("clinic.site.orderOwn") }, { value: "name", label: t("clinic.site.orderName") }]} onChange={(employeeOrder) => set({ employeeOrder })} />
            </Row>
            <Row icon="services" title={t("clinic.site.offer")} hint={t("clinic.site.offerHint")}><Link href="/clinic/online/offer" className={outline}>{t("common.edit")}</Link></Row>
            <Row icon="tag" title={t("clinic.settings.onlineShowPrices")} on={book.onlineShowPrices} onChange={(onlineShowPrices) => put({ onlineShowPrices })} />
            <Row icon="camera" title={t("clinic.site.showPhotos")} on={page.showPhotos} onChange={(showPhotos) => set({ showPhotos })} />
            <div className="h-2" />
          </Panel>
        </div>
        <div id="notifications" className="scroll-mt-20">
          <Panel title={t("clinic.site.part.notifications")}>
            {!mail && <p className="px-5 text-sm text-warning-ink">{t("clinic.message.mailOff")}</p>}
            <Row icon="employees" title={t("clinic.site.notifyEmployee")} on={page.notifyEmployee} onChange={(notifyEmployee) => set({ notifyEmployee })} hint={t("clinic.site.notifyEmployeeHint")} />
            <Row icon="link" title={t("clinic.site.approveByEmail")} on={page.approveByEmail} onChange={(approveByEmail) => set({ approveByEmail })} hint={t("clinic.site.approveByEmailHint")} />
            <Row icon="mail" title={t("clinic.site.notifyTo")} hint={t("clinic.site.notifyToHint")}><Recipients value={page.notifyTo} onChange={(notifyTo) => set({ notifyTo })} /></Row>
            <Row icon="external" title={t("clinic.site.staffAddress")} hint={t("clinic.site.staffAddressHint")}>
              <input type="url" value={page.staffAddress ?? ""} maxLength={300} placeholder="https://" aria-label={t("clinic.site.staffAddress")} onChange={(e) => set({ staffAddress: e.target.value.trim() || null })} className={inputClass} />
            </Row>
            <div className="h-2" />
          </Panel>
        </div>
        <SaveLine dirty={dirty.book || dirty.page} save={save} onSaved={() => setDirty({ book: false, page: false })} />
      </div>
    </div>
  );
}

/** Kept as typed: turning it into a list on every key would eat the comma. */
function Recipients({ value, onChange }: { value: string[]; onChange: (list: string[]) => void }) {
  const t = useTranslations();
  const [typed, setTyped] = useState(value.join("\n"));
  return <textarea rows={2} value={typed} aria-label={t("clinic.site.notifyTo")} onChange={(e) => { setTyped(e.target.value); onChange(e.target.value.split(/[\n,;]+/u).map((x) => x.trim()).filter(Boolean)); }} className={inputClass} />;
}
