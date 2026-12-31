"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { inputBase } from "@/app/(clinic)/_ui/form";
import { VISIT_MESSAGES } from "@/lib/clinic/enums";
import type { ClinicOptions } from "@/lib/clinic/options";
import type { Blank } from "@/lib/clinic/words";
import { Switch, TimeSelect } from "../../../_ui/fields";
import { Icon, type IconName } from "../../../_ui/icons";
import { OptionForm } from "../../../_ui/OptionForm";
import { Words } from "./Words";

const KINDS = [...VISIT_MESSAGES, "form"] as const;
type Kind = (typeof KINDS)[number];
const ICONS: Record<Kind, IconName> = { reminder: "bell", scheduled: "calendar", changed: "time", cancelled: "close", accepted: "check", rejected: "out", form: "forms" };
const VISIT_BLANKS: Blank[] = ["client", "clinic", "place", "phone", "employee", "services", "date", "time", "meeting", "link"];

/** One group inside the notification card, with its name centred over it. */
function Part({ title, hint, children }: { title: string; hint: ReactNode; children?: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 text-sm">
      <h3 className="text-center text-base">{title}</h3>
      <p className="text-center text-muted">{hint}</p>
      {children}
    </section>
  );
}
/** A subject of its own below the card: its name on a line, then what it is about. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="text-sm"><h2 className="mb-2.5 border-b border-rule pb-1.5 text-lg">{title}</h2>{children}</section>;
}

export function MessageSettings({ initial, usual, mail, site, color, mayEditClients }: {
  initial: ClinicOptions["messages"]; usual: Record<string, { subject: string; body: string }>; mail: boolean; site: boolean; color: string; mayEditClients: boolean;
}) {
  const t = useTranslations();
  const [kind, setKind] = useState<Kind>("reminder");
  return (
    <OptionForm section="messages" initial={initial}>
      {(value, set) => {
        const rule = value[kind];
        const put = (change: Partial<typeof rule>) => set({ [kind]: { ...rule, ...change } });
        const days = (at: 0 | 1, label: string) => (
          <select
            value={value.reminderDays[at] ?? ""} aria-label={label} className={inputBase}
            onChange={(e) => { const next = [...value.reminderDays]; next[at] = Number(e.target.value); set({ reminderDays: next }); }}
          >
            {[1, 2, 3, 4, 5, 6, 7].filter((d) => d !== value.reminderDays[1 - at]).map((d) => <option key={d} value={d}>{t("clinic.message.dayCount", { n: d })}</option>)}
          </select>
        );
        return (
          <>
            <h2 className="border-b border-rule pb-1.5 text-lg">{t("clinic.message.notifications")}</h2>
            <div className="-mt-1">
              <div role="tablist" aria-label={t("clinic.message.notifications")} className="flex overflow-x-auto">
                {KINDS.map((k) => (
                  <button
                    key={k} type="button" role="tab" aria-selected={k === kind} onClick={() => setKind(k)}
                    className={`-mb-px flex min-h-11 shrink-0 items-center gap-1.5 border px-3 text-sm whitespace-nowrap not-first:-ml-px ${k === kind ? "z-10 border-line border-b-surface bg-surface text-foreground" : "border-line bg-strip text-muted hover:text-foreground"}`}
                  >
                    <Icon name={ICONS[k]} size={16} /> {t(`clinic.message.tab.${k}`)}
                  </button>
                ))}
              </div>
              <div role="tabpanel" className="grid grid-cols-1 gap-x-8 gap-y-7 border border-line px-5 py-5 sm:grid-cols-2">
                <Part title={t("clinic.message.notifyClients")} hint={t(`clinic.message.when.${kind}`)}>
                  <div className="flex flex-wrap justify-center gap-x-8">
                    <Switch green on={rule.email} disabled={!mail && !rule.email} onChange={(email) => put({ email })}>{t("clinic.message.emailShort")}</Switch>
                    <Switch green on={rule.whatsapp} onChange={(whatsapp) => put({ whatsapp })}>WhatsApp</Switch>
                  </div>
                  {kind === "form" && !site && <p className="text-center text-warning-ink">{t("clinic.message.needsSite")}</p>}
                </Part>
                {kind === "reminder" ? (
                  <Part title={t("clinic.message.whenToSend")} hint={t.rich("clinic.message.sendBefore", { days: () => <span key="d" className="mx-1 inline-block">{days(0, t("clinic.message.daysBefore"))}</span> })}>
                    <div className="flex flex-wrap items-center justify-center gap-x-3">
                      <Switch green on={value.reminderDays.length > 1} onChange={(on) => set({ reminderDays: on ? [value.reminderDays[0], value.reminderDays[0] === 7 ? 1 : value.reminderDays[0] + 1] : [value.reminderDays[0]] })}>{t("clinic.message.secondReminder")}</Switch>
                      {value.reminderDays.length > 1 && days(1, t("clinic.message.secondReminder"))}
                    </div>
                  </Part>
                ) : kind === "form" ? null : (
                  <Part title={t("clinic.message.notifyStaff")} hint={t("clinic.message.tellStaff")}>
                    <div className="flex justify-center"><Switch green on={rule.staff} disabled={!mail && !rule.staff} onChange={(staff) => put({ staff })}>{t("clinic.message.emailShort")}</Switch></div>
                  </Part>
                )}
                <Part title={t("clinic.message.templates")} hint={t("clinic.message.templatesHint")}>
                  <Words key={kind} label={t("clinic.message.template")} words={rule} usual={usual[kind]} email={rule.email} color={color} blanks={VISIT_BLANKS} onChange={put} />
                </Part>
                {kind === "reminder" && (
                  <Part title={t("clinic.message.confirmations")} hint={t("clinic.message.confirmationsHint")}>
                    <p className="text-center"><Link href="/clinic/online" className="text-accent hover:underline">{t("clinic.nav.onlineBooking")}</Link></p>
                  </Part>
                )}
              </div>
            </div>
            <Section title={t("clinic.message.window")}>
              <p className="mb-3">{t("clinic.message.windowHint")}</p>
              <span className="flex flex-wrap items-center gap-2">
                {t("clinic.message.sendFrom")}
                <TimeSelect value={value.from} step={30} to={1380} label={t("clinic.book.from")} className="w-28" onChange={(from) => set({ from, to: Math.max(value.to, from + 60) })} />
                {t("clinic.message.sendUntil")}
                <TimeSelect value={value.to} step={30} from={value.from + 60} label={t("clinic.book.to")} className="w-28" onChange={(to) => set({ to })} />
              </span>
            </Section>
            <Section title={t("clinic.message.clientOptions")}>
              <p>{t("clinic.message.clientOptionsHint")} {mayEditClients && <Link href="/clinic/clients" className="text-accent hover:underline">{t("clinic.nav.clients")}</Link>}</p>
            </Section>
          </>
        );
      }}
    </OptionForm>
  );
}
