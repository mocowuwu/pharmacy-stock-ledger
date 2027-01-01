"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  AttendanceFormError,
  addAttendeeToStaff,
  setAttendeeEmployee,
  createAttendee,
  decideDeviceRequest,
  decideOvertimeRequest,
  reviewAttendanceFlag,
  revokeAttendeeDevice,
  saveClinic,
  setAttendeePassword,
  setAttendeeSuspended,
  setClinicArchived,
  updateAttendee,
  type WeekInput,
} from "@/lib/dal/attendance";
import { AuthenticationError, PermissionError } from "@/lib/dal/session";

/**
 * What a form gets back: an error code (rendered through
 * `attendance.errors.<code>`) and the field it is about. Never a sentence.
 */
export type AttendanceFormState = {
  error?: string;
  field?: string;
  saved?: boolean;
  /** A password made for them, shown once. */
  temporaryPassword?: string | null;
  userId?: string;
};

function codeFor(error: unknown): { error: string; field?: string } {
  if (error instanceof PermissionError || error instanceof AuthenticationError) return { error: "not_allowed" };
  if (error instanceof AttendanceFormError) return { error: error.code, field: error.field };
  console.error(error);
  return { error: "unknown" };
}

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/** The week editor posts `mode1`..`mode7`, `start1`.., `end1`... */
function weekFrom(formData: FormData): WeekInput {
  const week: WeekInput = [];
  for (let weekday = 1; weekday <= 7; weekday++) {
    const mode = field(formData, `mode${weekday}`);
    week.push({
      weekday,
      mode: mode === "work" || mode === "off" ? mode : "inherit",
      start: field(formData, `start${weekday}`),
      end: field(formData, `end${weekday}`),
    });
  }
  return week;
}

function refresh() {
  revalidatePath("/clinic", "layout");
}

export async function saveClinicAction(
  _previous: AttendanceFormState,
  formData: FormData,
): Promise<AttendanceFormState> {
  const id = field(formData, "id") || null;
  let savedId: string;
  try {
    savedId = await saveClinic(
      id,
      {
        name: field(formData, "name"),
        address: field(formData, "address"),
        latitude: field(formData, "latitude"),
        longitude: field(formData, "longitude"),
        radiusM: field(formData, "radiusM"),
        maxAccuracyM: field(formData, "maxAccuracyM"),
        graceMinutes: field(formData, "graceMinutes"),
        overtimeMinMinutes: field(formData, "overtimeMinMinutes"),
        outsideLimitMinutes: field(formData, "outsideLimitMinutes"),
        pingMinutes: field(formData, "pingMinutes"),
        timezone: field(formData, "timezone"),
        branchId: field(formData, "branchId"),
      },
      weekFrom(formData),
    );
  } catch (error) {
    return codeFor(error);
  }
  refresh();
  if (!id) redirect(`/clinic/attendance/places/${savedId}?saved=1`);
  return { saved: true };
}

export async function archiveClinicAction(formData: FormData) {
  const id = field(formData, "id");
  const archived = field(formData, "archived") === "1";
  try {
    await setClinicArchived(id, archived);
  } catch (error) {
    redirect(`/clinic/attendance/places/${id}?error=${codeFor(error).error}`);
  }
  refresh();
  redirect(`/clinic/attendance/places/${id}`);
}

export async function createAttendeeAction(
  _previous: AttendanceFormState,
  formData: FormData,
): Promise<AttendanceFormState> {
  try {
    const created = await createAttendee({
      username: field(formData, "username"),
      fullName: field(formData, "fullName"),
      locale: field(formData, "locale") === "en" ? "en" : "id",
      clinicId: field(formData, "clinicId"),
      graceMinutes: field(formData, "graceMinutes"),
      password: field(formData, "password"),
      mustChange: field(formData, "mustChange") === "on",
      staff: field(formData, "staff"),
    });
    refresh();
    return { saved: true, temporaryPassword: created.temporaryPassword, userId: created.userId };
  } catch (error) {
    return codeFor(error);
  }
}

export async function updateAttendeeAction(
  _previous: AttendanceFormState,
  formData: FormData,
): Promise<AttendanceFormState> {
  try {
    await updateAttendee(
      field(formData, "id"),
      {
        username: field(formData, "username"),
        fullName: field(formData, "fullName"),
        locale: field(formData, "locale") === "en" ? "en" : "id",
        clinicId: field(formData, "clinicId"),
        graceMinutes: field(formData, "graceMinutes"),
      },
      weekFrom(formData),
    );
  } catch (error) {
    return codeFor(error);
  }
  refresh();
  return { saved: true };
}

export async function setPasswordAction(
  _previous: AttendanceFormState,
  formData: FormData,
): Promise<AttendanceFormState> {
  try {
    const result = await setAttendeePassword(
      field(formData, "id"),
      field(formData, "password"),
      field(formData, "mustChange") === "on",
    );
    return { saved: true, temporaryPassword: result.temporaryPassword };
  } catch (error) {
    return codeFor(error);
  }
}

export async function suspendAttendeeAction(formData: FormData) {
  const id = field(formData, "id");
  const suspend = field(formData, "suspend") === "1";
  const back = new URLSearchParams();
  try {
    await setAttendeeSuspended(id, suspend);
  } catch (error) {
    back.set("error", codeFor(error).error);
  }
  refresh();
  redirect(`/clinic/attendance/people/${id}/settings?${back.toString()}`);
}

/** Every decision returns to the review screen, which stays in order. */
async function decide(run: () => Promise<unknown>, done: string, returnTo: string) {
  const back = new URLSearchParams();
  try {
    await run();
    back.set("done", done);
  } catch (error) {
    back.set("error", codeFor(error).error);
  }
  refresh();
  redirect(`${returnTo.startsWith("/clinic/attendance") ? returnTo.split("?")[0] : "/clinic/attendance/review"}?${back.toString()}`);
}

export async function decideDeviceAction(formData: FormData) {
  const decision = field(formData, "decision") === "reject" ? "reject" : "approve";
  await decide(
    () => decideDeviceRequest(field(formData, "id"), decision, field(formData, "note")),
    decision === "approve" ? "device_approved" : "device_rejected",
    field(formData, "returnTo"),
  );
}

export async function revokeDeviceAction(formData: FormData) {
  await decide(
    () => revokeAttendeeDevice(field(formData, "id")),
    "device_revoked",
    field(formData, "returnTo"),
  );
}

export async function decideOvertimeAction(formData: FormData) {
  const decision = field(formData, "decision") === "reject" ? "reject" : "approve";
  await decide(
    () => decideOvertimeRequest(field(formData, "id"), decision, field(formData, "note")),
    decision === "approve" ? "overtime_approved" : "overtime_rejected",
    field(formData, "returnTo"),
  );
}

export async function reviewFlagAction(formData: FormData) {
  await decide(
    () => reviewAttendanceFlag(field(formData, "id"), field(formData, "note")),
    "flag_reviewed",
    field(formData, "returnTo"),
  );
}

/** Back to the person's settings, saying why if it was refused. */
async function onSettings(id: string, run: () => Promise<unknown>) {
  const back = new URLSearchParams();
  try {
    await run();
  } catch (error) {
    back.set("error", codeFor(error).error);
  }
  refresh();
  redirect(`/clinic/attendance/people/${id}/settings?${back.toString()}`);
}

export async function linkStaffAction(formData: FormData) {
  const id = field(formData, "id");
  await onSettings(id, () => setAttendeeEmployee(id, field(formData, "employeeId") || null));
}

export async function addStaffAction(formData: FormData) {
  const id = field(formData, "id");
  await onSettings(id, () => addAttendeeToStaff(id));
}

/** The list's one button: each `staff:<account>` field that was filled in. */
export async function connectStaffAction(formData: FormData) {
  let error: string | null = null;
  for (const [name, value] of formData) {
    if (!name.startsWith("staff:") || typeof value !== "string" || !value) continue;
    const id = name.slice("staff:".length);
    try {
      await (value === "new" ? addAttendeeToStaff(id) : setAttendeeEmployee(id, value));
    } catch (e) {
      // The others are still connected; this one stays on the list.
      error = codeFor(e).error;
    }
  }
  refresh();
  redirect(`/clinic/attendance/places${error ? `?error=${error}` : ""}`);
}

/** The same link, made from the staff member's page. */
export async function linkFromStaffAction(formData: FormData) {
  const employeeId = field(formData, "employeeId");
  const id = field(formData, "attendeeId");
  let error: string | null = null;
  try {
    if (id) await setAttendeeEmployee(id, employeeId);
  } catch (e) {
    error = codeFor(e).error;
  }
  refresh();
  redirect(`/clinic/employees/${encodeURIComponent(employeeId)}/attendance${error ? `?error=${error}` : ""}`);
}
