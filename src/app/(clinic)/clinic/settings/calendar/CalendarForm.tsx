"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { CalendarSettings } from "@/lib/dal/clinic/calendar";
import { saveCalendarAction, syncCalendarAction } from "../../setup-actions";
import type { Failure } from "../../result";
import { Switch } from "../../../_ui/fields";
import { SaveLine } from "../../../_ui/OptionForm";
import { Panel, Refusal } from "../../../_ui/parts";
import { outline } from "../../../_ui/styles";

const STEPS = ["1", "2", "3", "4"] as const;

export function CalendarForm({ initial, lastRun }: { initial: Omit<CalendarSettings, "lastRunAt">; lastRun: string | null }) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState(() => ({
    enabled: initial.enabled, keyFile: "", masterCalendarId: initial.masterCalendarId, showServices: initial.showServices,
    staff: initial.staff.map(({ userId, calendarId }) => ({ userId, calendarId })),
  }));
  const [dirty, setDirty] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<typeof form>) => { setForm((f) => ({ ...f, ...change })); setDirty(true); setSent(null); };

  const calendarInput = (value: string, label: string, onChange: (value: string) => void) => (
    <input type="email" value={value} maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-label={label} onChange={(e) => onChange(e.target.value)} className={inputClass} />
  );
  const nameOf = (id: string) => (id === initial.masterCalendarId ? t("clinic.calendar.master") : initial.staff.find((s) => s.calendarId === id)?.name ?? id);

  return (
    <>
      <Panel title={t("clinic.calendar.connect")}>
        <div className="flex flex-col gap-3.5 px-5 pb-5 text-sm">
          <p>{t("clinic.calendar.hint")}</p>
          <ol className="list-decimal space-y-1 pl-5">{STEPS.map((step) => <li key={step}>{t(`clinic.calendar.steps.${step}`)}</li>)}</ol>
          <Field label={t("clinic.calendar.keyFile")} hint={t(initial.robotEmail ? "clinic.calendar.keyStored" : "clinic.calendar.keyHint")}>
            <input type="file" accept="application/json,.json" className={inputClass} onChange={async (e) => set({ keyFile: (await e.target.files?.[0]?.slice(0, 20_000).text()) ?? "" })} />
          </Field>
          {initial.robotEmail && (
            <p>{t("clinic.calendar.shareWith")} <span className="font-medium break-all select-all">{initial.robotEmail}</span></p>
          )}
        </div>
      </Panel>
      <Panel title={t("clinic.calendar.calendars")}>
        <div className="flex flex-col gap-3.5 px-5 pb-5">
          <Field label={t("clinic.calendar.master")} hint={t("clinic.calendar.masterHint")}>
            {calendarInput(form.masterCalendarId, t("clinic.calendar.master"), (masterCalendarId) => set({ masterCalendarId }))}
          </Field>
          {initial.staff.length > 0 && <p className="border-t border-rule pt-3.5 text-sm text-muted">{t("clinic.calendar.staffHint")}</p>}
          {initial.staff.map((person, at) => (
            <Field key={person.userId} label={person.name}>
              {calendarInput(form.staff[at].calendarId, person.name, (calendarId) => set({ staff: form.staff.map((s, i) => (i === at ? { ...s, calendarId } : s)) }))}
            </Field>
          ))}
        </div>
      </Panel>
      <Panel title={t("clinic.calendar.sync")}>
        <div className="flex flex-col gap-3.5 px-5 pb-5 text-sm">
          <Switch on={form.enabled} onChange={(enabled) => set({ enabled })}><span className="font-medium">{t("clinic.calendar.enabled")}</span><span className="block text-muted">{t("clinic.calendar.enabledHint")}</span></Switch>
          <Switch on={form.showServices} onChange={(showServices) => set({ showServices })}><span className="font-medium">{t("clinic.calendar.showServices")}</span><span className="block text-muted">{t("clinic.calendar.showServicesHint")}</span></Switch>
          <div className="flex flex-wrap items-center gap-3 border-t border-rule pt-3.5">
            <button type="button" className={outline} disabled={busy || dirty || !initial.enabled} onClick={() => start(async () => {
              const result = await syncCalendarAction();
              setFailure(result.ok ? null : result);
              setSent(result.ok && result.data ? t("clinic.calendar.sent", { written: result.data.written, removed: result.data.removed, waiting: result.data.waiting }) : null);
              router.refresh();
            })}>{t(busy ? "common.loading" : "clinic.calendar.syncNow")}</button>
            <span role="status" className="text-muted">{sent ?? (lastRun ? t("clinic.calendar.lastRun", { when: lastRun }) : "")}</span>
          </div>
          {initial.problems.map((problem, at) => (
            <Alert key={at}>
              {problem.code === "calendar"
                ? t("clinic.calendar.problem.calendar", { name: nameOf(problem.calendar ?? ""), status: problem.status ?? 0 })
                : t(`clinic.calendar.problem.${problem.code}`)}
            </Alert>
          ))}
          <Refusal failure={failure} />
        </div>
      </Panel>
      <SaveLine dirty={dirty} save={() => saveCalendarAction(form)} onSaved={() => { setForm((f) => ({ ...f, keyFile: "" })); setDirty(false); router.refresh(); }} />
    </>
  );
}
