import type { FormAnswers, FormFileInput } from "@/lib/clinic/answers";
import { ClinicError } from "@/lib/clinic/errors";
import { MAX_FORM_TOTAL_BYTES } from "@/lib/clinic/files";

/** The answers and files of one filled-in form, as `formBody` packed them. What they hold is checked by `takeForm`. */
export async function readFormBody(body: FormData): Promise<{ answers: FormAnswers; files: FormFileInput[] }> {
  let sent: unknown;
  try {
    sent = JSON.parse(String(body.get("answers") ?? "{}"));
  } catch {
    throw new ClinicError("form_invalid");
  }
  if (!sent || typeof sent !== "object" || Array.isArray(sent)) throw new ClinicError("form_invalid");
  const answers: FormAnswers = {};
  for (const [id, value] of Object.entries(sent)) {
    if (typeof value === "string") answers[id] = value;
    else if (Array.isArray(value) && value.every((v) => typeof v === "string")) answers[id] = value;
    else throw new ClinicError("form_invalid");
  }
  const attached = [...body.entries()].flatMap(([key, value]) => (key.startsWith("file:") && value instanceof File && value.size > 0 ? [{ fieldId: key.slice(5), file: value }] : []));
  if (attached.reduce((sum, a) => sum + a.file.size, 0) > MAX_FORM_TOTAL_BYTES) throw new ClinicError("file_too_large");
  const files = await Promise.all(attached.map(async (a) => ({ fieldId: a.fieldId, name: a.file.name, bytes: new Uint8Array(await a.file.arrayBuffer()) })));
  return { answers, files };
}
