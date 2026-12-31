import { revalidatePath } from "next/cache";
import { AlertConfigError } from "@/lib/alerts/config";
import { AlertError } from "@/lib/dal/alerts";
import { ImportError } from "@/lib/dal/import";
import { OfflineReviewError } from "@/lib/dal/offline";
import { AuthenticationError, PermissionError } from "@/lib/dal/session";
import { SettingsError } from "@/lib/dal/settings";
import { UserError } from "@/lib/dal/users";
import { BranchError } from "@/lib/branches/branches";
import { ClinicError } from "@/lib/clinic/errors";
import type { BookingIssue } from "@/lib/clinic/scheduling";
import { HistoryImportError } from "@/lib/history/import";
import { PanelError } from "@/lib/panel/entries";
import { CountError } from "@/lib/stock/count";
import { LedgerError } from "@/lib/stock/ledger";
import { SaleError } from "@/lib/stock/sale";
import { TransferError } from "@/lib/stock/transfer";

/**
 * What every clinic action hands back. `error` is a message key, never a
 * sentence; `issues` is the list of scheduling rules a booking broke.
 */
export type Failure = {
  ok: false;
  error: string;
  code: string;
  detail?: Record<string, string | number>;
  issues?: BookingIssue[];
  /** What is wrong with each field of a form, as codes under `errors`. */
  fields?: Record<string, string>;
};
export type Result<T> = { ok: true; data: T } | Failure;

/** The pharmacy's own refusals. They keep the words its screens use. */
const PHARMACY = [
  SaleError, LedgerError, UserError, SettingsError, CountError, AlertError, AlertConfigError, OfflineReviewError, PanelError, ImportError, HistoryImportError,
  TransferError, BranchError,
];

export async function attempt<T>(run: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    if (error instanceof ClinicError) {
      return {
        ok: false, error: `clinic.errors.${error.code}`, code: error.code, detail: error.detail, issues: error.issues,
      };
    }
    if (error instanceof PermissionError || error instanceof AuthenticationError) {
      return { ok: false, error: "errors.not_allowed", code: "not_allowed" };
    }
    if (PHARMACY.some((kind) => error instanceof kind)) {
      const { code, detail } = error as { code: string; detail?: Record<string, unknown> };
      const said = Object.entries(detail ?? {}).filter((e): e is [string, string | number] => typeof e[1] === "string" || typeof e[1] === "number");
      return { ok: false, error: `errors.${code}`, code, detail: Object.fromEntries(said) };
    }
    console.error(error);
    return { ok: false, error: "errors.unknown", code: "unknown" };
  }
}

/** Runs a change and lets every clinic screen pick it up. */
export async function change<T>(run: () => Promise<T>) {
  const result = await attempt(run);
  if (result.ok) revalidatePath("/clinic", "layout");
  return result;
}
