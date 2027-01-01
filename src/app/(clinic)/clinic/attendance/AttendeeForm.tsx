"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, Card, Field, SectionHeading, buttonPrimary, inputClass } from "./_ui/pieces";
import {
  createAttendeeAction,
  setPasswordAction,
  updateAttendeeAction,
  type AttendanceFormState,
} from "./actions";
import { WeekEditor, type WeekDay } from "./WeekEditor";
import { SaveBar } from "@/app/(clinic)/_ui/parts";

export type AttendeeValues = {
  id: string | null;
  username: string;
  fullName: string;
  locale: "id" | "en";
  clinicId: string;
  graceMinutes: string;
};

type Clinic = { id: string; name: string; week: Record<number, string> };

/** A password shown once: made by the system, so nobody else knows it. */
function OneTimePassword({ password }: { password: string }) {
  const t = useTranslations("attendance.people");
  return (
    <div className="rounded-xl border border-accent/40 bg-accent-soft px-5 py-4 text-center">
      <p className="text-sm text-muted">{t("generatedPassword")}</p>
      <p className="mt-1 font-mono text-2xl font-semibold tracking-wide text-accent select-all">{password}</p>
      <p className="mt-2 text-xs text-muted">{t("generatedPasswordHelp")}</p>
    </div>
  );
}

/** The password fields: blank makes one; typed, the owner chooses and may ask for it to be changed. */
function PasswordFields() {
  const t = useTranslations("attendance.people");
  const [typed, setTyped] = useState("");
  return (
    <>
      <Field label={t("password")} hint={t("passwordHint")}>
        <input
          name="password"
          type="text"
          autoComplete="off"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className={`${inputClass} font-mono`}
          maxLength={200}
        />
      </Field>
      {typed && (
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" name="mustChange" className="h-5 w-5" />
          {t("mustChange")}
        </label>
      )}
    </>
  );
}

export function AttendeeForm({
  values,
  clinics,
  week,
  fromClinic = false,
  followsStaff = false,
  staff,
}: {
  values: AttendeeValues;
  clinics: Clinic[];
  /** Opened from a clinic's "add person": that clinic is the answer unless changed. */
  fromClinic?: boolean;
  /** On the staff list: the clinic schedule is their week. */
  followsStaff?: boolean;
  /** Only for somebody new: who they may be on the staff list. */
  staff?: { id: string; name: string }[];
  /** Only when editing: their own days over the clinic's. */
  week?: WeekDay[];
}) {
  const t = useTranslations("attendance");
  const editing = values.id !== null;
  const [state, action, pending] = useActionState<AttendanceFormState, FormData>(
    editing ? updateAttendeeAction : createAttendeeAction,
    {},
  );
  const [clinicId, setClinicId] = useState(values.clinicId);
  const [choosing, setChoosing] = useState(!(fromClinic && values.clinicId));
  const chosen = clinics.find((c) => c.id === clinicId);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error || state.saved) top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [state]);

  const err = (name: string) => (state.field === name && state.error ? t(`errors.${state.error as "unknown"}`) : null);

  if (!editing && state.saved && state.userId) {
    return (
      <Card className="flex flex-col gap-4 p-6">
        <p className="font-medium">{t("people.created")}</p>
        {state.temporaryPassword ? <OneTimePassword password={state.temporaryPassword} /> : <p className="text-sm text-muted">{t("people.createdOwnPassword")}</p>}
        <p className="text-sm text-muted">{t("people.nextSteps")}</p>
        <Link href={`/clinic/attendance/people/${state.userId}`} className={buttonPrimary}>
          {t("people.open")}
        </Link>
      </Card>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-5 pb-24">
      <div ref={top} />
      {values.id && <input type="hidden" name="id" value={values.id} />}
      {state.error && <Alert>{state.field ? t("errors.checkFields") : t(`errors.${state.error as "unknown"}`)}</Alert>}
      {editing && state.saved && <Alert tone="notice">{t("people.saved")}</Alert>}

      <Card className="flex flex-col gap-4 p-5">
        <Field label={t("people.fullName")} required error={err("fullName")}>
          <input name="fullName" defaultValue={values.fullName} className={inputClass} required maxLength={100} />
        </Field>
        <Field label={t("people.username")} required hint={t("people.usernameHint")} error={err("username")}>
          <input
            name="username"
            defaultValue={values.username}
            className={inputClass}
            required
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </Field>
        {choosing || !chosen ? (
          <Field label={t("people.clinic")} required hint={editing ? t("people.moveHint") : undefined} error={err("clinicId")}>
            <select name="clinicId" value={clinicId} onChange={(e) => setClinicId(e.target.value)} className={inputClass} required>
              <option value="">{t("people.chooseClinic")}</option>
              {clinics.map((clinic) => (
                <option key={clinic.id} value={clinic.id}>
                  {clinic.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl bg-accent-soft/60 px-4 py-2.5">
            <input type="hidden" name="clinicId" value={clinicId} />
            <p className="text-sm">
              <span className="block text-xs text-muted">{t("people.clinic")}</span>
              <span className="font-medium">{chosen.name}</span>
            </p>
            <button type="button" onClick={() => setChoosing(true)} className="min-h-11 px-2 text-sm font-medium text-accent">
              {t("people.changeClinic")}
            </button>
          </div>
        )}
        <Field label={t("people.locale")}>
          <select name="locale" defaultValue={values.locale} className={inputClass}>
            <option value="id">Bahasa Indonesia</option>
            <option value="en">English</option>
          </select>
        </Field>
        <Field label={t("people.grace")} hint={t("people.graceHint")} error={err("graceMinutes")}>
          <input name="graceMinutes" defaultValue={values.graceMinutes} inputMode="numeric" className={inputClass} />
        </Field>
        {/* Nothing to choose until somebody on the staff list has no account. */}
        {staff && staff.length > 0 && (
          <Field label={t("staff.person")} hint={t("connect.newHint")} error={err("staff")}>
            <select name="staff" defaultValue="" className={inputClass}>
              <option value="">{t("connect.newStaff")}</option>
              {staff.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        {!editing && <PasswordFields />}
        {!editing && err("password") && <Alert>{err("password")}</Alert>}
      </Card>

      {/* Their own week is not used while they follow the clinic's schedule, and is not thrown away either. */}
      {editing && week && followsStaff && week.map((d) => (
        <span key={d.weekday}>
          <input type="hidden" name={`mode${d.weekday}`} value={d.mode} />
          <input type="hidden" name={`start${d.weekday}`} value={d.start} />
          <input type="hidden" name={`end${d.weekday}`} value={d.end} />
        </span>
      ))}

      {editing && week && !followsStaff && (
        <Card className="flex flex-col gap-4 p-5">
          <SectionHeading>{t("people.week")}</SectionHeading>
          <p className="-mt-2 text-sm text-muted">{t("people.weekHelp")}</p>
          <WeekEditor
            initial={week}
            allowInherit
            clinicWeek={clinics.find((c) => c.id === clinicId)?.week}
          />
        </Card>
      )}

      <SaveBar>
        <button type="submit" className={buttonPrimary} disabled={pending}>
          {pending ? t("saving") : editing ? t("people.save") : t("people.create")}
        </button>
      </SaveBar>
    </form>
  );
}

/** Setting a new password: typed by the owner, or made and shown once. */
export function PasswordForm({ id }: { id: string }) {
  const t = useTranslations("attendance");
  const [state, action, pending] = useActionState<AttendanceFormState, FormData>(setPasswordAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      {state.error && <Alert>{t(`errors.${state.error as "unknown"}`)}</Alert>}
      {state.saved && (state.temporaryPassword ? <OneTimePassword password={state.temporaryPassword} /> : <Alert tone="notice">{t("people.passwordSet")}</Alert>)}
      <PasswordFields />
      <div>
        <button type="submit" className={buttonPrimary} disabled={pending}>
          {t("people.setPassword")}
        </button>
      </div>
    </form>
  );
}
