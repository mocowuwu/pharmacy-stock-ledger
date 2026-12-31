"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, Card, Field, SectionHeading, buttonPrimary, buttonSecondary, inputClass } from "./_ui/pieces";
import { saveClinicAction, type AttendanceFormState } from "./actions";
import { WeekEditor, type WeekDay } from "./WeekEditor";
import { SaveBar } from "@/app/(clinic)/_ui/parts";

export type ClinicValues = {
  id: string | null;
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radiusM: string;
  maxAccuracyM: string;
  graceMinutes: string;
  overtimeMinMinutes: string;
  outsideLimitMinutes: string;
  pingMinutes: string;
  timezone: string;
  /** The location on the clinic's side that this is, or blank. */
  branchId: string;
};

/**
 * A clinic: where it is, how big its circle is, and its week.
 *
 * The position can come from the browser standing in the clinic ("use where I
 * am") or be pasted from a map; "check on a map" opens what was typed so a
 * slipped digit is seen before anyone is turned away at the door.
 */
export function ClinicForm({ values, week, zones, places }: {
  values: ClinicValues; week: WeekDay[]; zones: Array<{ zone: string; label: string }>; places: Array<{ id: string; name: string }>;
}) {
  const t = useTranslations("attendance");
  const [state, action, pending] = useActionState<AttendanceFormState, FormData>(saveClinicAction, {});
  const [lat, setLat] = useState(values.latitude);
  const [lng, setLng] = useState(values.longitude);
  const [locating, setLocating] = useState<"idle" | "busy" | "failed">("idle");
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.error || state.saved) top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [state]);

  function locate() {
    if (!("geolocation" in navigator)) {
      setLocating("failed");
      return;
    }
    setLocating("busy");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLat(position.coords.latitude.toFixed(6));
        setLng(position.coords.longitude.toFixed(6));
        setLocating("idle");
      },
      () => setLocating("failed"),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  }

  /** A pasted "-8.670458, 115.212629" fills both fields. */
  function pasteLat(text: string) {
    const pair = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/u.exec(text);
    if (pair) {
      setLat(pair[1]);
      setLng(pair[2]);
    } else {
      setLat(text);
    }
  }

  const err = (name: string) => (state.field === name && state.error ? t(`errors.${state.error as "unknown"}`) : null);
  const mapLink =
    lat && lng ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}` : null;

  return (
    <form action={action} className="flex flex-col gap-5 pb-24">
      <div ref={top} />
      {values.id && <input type="hidden" name="id" value={values.id} />}
      {state.error && !state.field && <Alert>{t(`errors.${state.error as "unknown"}`)}</Alert>}
      {state.error && state.field && <Alert>{t("errors.checkFields")}</Alert>}
      {state.saved && <Alert tone="notice">{t("clinics.saved")}</Alert>}

      <Card className="flex flex-col gap-4 p-5">
        <Field label={t("clinics.name")} required error={err("name")}>
          <input name="name" defaultValue={values.name} className={inputClass} maxLength={80} required />
        </Field>
        <Field label={t("clinics.address")}>
          <input name="address" defaultValue={values.address} className={inputClass} maxLength={200} />
        </Field>
        {places.length > 0 && (!values.branchId || places.some((p) => p.id === values.branchId)) ? (
          <Field label={t("clinics.location")} hint={t("clinics.locationHint")} error={err("branchId")}>
            <select name="branchId" defaultValue={values.branchId} className={inputClass}>
              <option value="">{t("clinics.noLocation")}</option>
              {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        ) : (
          <input type="hidden" name="branchId" value={values.branchId} />
        )}
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <SectionHeading>{t("clinics.where")}</SectionHeading>
        <p className="-mt-2 text-sm text-muted">{t("clinics.whereHelp")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("clinics.latitude")} required error={err("latitude")} hint={t("clinics.pasteHint")}>
            <input
              name="latitude"
              value={lat}
              onChange={(e) => pasteLat(e.target.value)}
              inputMode="decimal"
              className={inputClass}
              required
            />
          </Field>
          <Field label={t("clinics.longitude")} required error={err("longitude")}>
            <input
              name="longitude"
              value={lng}
              onChange={(e) => setLng(e.target.value)}
              inputMode="decimal"
              className={inputClass}
              required
            />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={locate} className={buttonSecondary} disabled={locating === "busy"}>
            {locating === "busy" ? t("clinics.locating") : t("clinics.useHere")}
          </button>
          {mapLink && (
            <a href={mapLink} target="_blank" rel="noreferrer" className={buttonSecondary}>
              {t("clinics.checkMap")}
            </a>
          )}
        </div>
        {locating === "failed" && <Alert tone="warning">{t("clinics.locateFailed")}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("clinics.radius")} hint={t("clinics.radiusHint")} error={err("radiusM")}>
            <input name="radiusM" defaultValue={values.radiusM} inputMode="numeric" className={inputClass} />
          </Field>
          <Field label={t("clinics.accuracy")} hint={t("clinics.accuracyHint")} error={err("maxAccuracyM")}>
            <input name="maxAccuracyM" defaultValue={values.maxAccuracyM} inputMode="numeric" className={inputClass} />
          </Field>
        </div>
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <SectionHeading>{t("clinics.rules")}</SectionHeading>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("clinics.grace")} hint={t("clinics.graceHint")} error={err("graceMinutes")}>
            <input name="graceMinutes" defaultValue={values.graceMinutes} inputMode="numeric" className={inputClass} />
          </Field>
          <Field label={t("clinics.overtimeMin")} hint={t("clinics.overtimeMinHint")} error={err("overtimeMinMinutes")}>
            <input
              name="overtimeMinMinutes"
              defaultValue={values.overtimeMinMinutes}
              inputMode="numeric"
              className={inputClass}
            />
          </Field>
          <Field label={t("clinics.outsideLimit")} hint={t("clinics.outsideLimitHint")} error={err("outsideLimitMinutes")}>
            <input
              name="outsideLimitMinutes"
              defaultValue={values.outsideLimitMinutes}
              inputMode="numeric"
              className={inputClass}
            />
          </Field>
          <Field label={t("clinics.ping")} hint={t("clinics.pingHint")} error={err("pingMinutes")}>
            <input name="pingMinutes" defaultValue={values.pingMinutes} inputMode="numeric" className={inputClass} />
          </Field>
          <Field label={t("clinics.timezone")} error={err("timezone")}>
            <select name="timezone" defaultValue={values.timezone} className={inputClass}>
              {zones.map(({ zone, label }) => (
                <option key={zone} value={zone}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <SectionHeading>{t("clinics.week")}</SectionHeading>
        <p className="-mt-2 text-sm text-muted">{t("clinics.weekHelp")}</p>
        {state.field?.startsWith("start") || state.field?.startsWith("end") ? (
          <Alert>{t(`errors.${state.error as "unknown"}`)}</Alert>
        ) : null}
        <WeekEditor initial={week} allowInherit={false} />
      </Card>

      <SaveBar>
        <button type="submit" className={buttonPrimary} disabled={pending}>
          {pending ? t("saving") : t("clinics.save")}
        </button>
      </SaveBar>
    </form>
  );
}
