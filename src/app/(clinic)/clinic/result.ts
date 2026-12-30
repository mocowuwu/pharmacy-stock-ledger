import { AuthenticationError, PermissionError } from "@/lib/dal/session";
import { SettingsError } from "@/lib/dal/settings";
import { UserError } from "@/lib/dal/users";
import { ClinicError } from "@/lib/clinic/errors";
import type { BookingIssue } from "@/lib/clinic/scheduling";
import { LedgerError } from "@/lib/stock/ledger";
import { SaleError } from "@/lib/stock/sale";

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
};
export type Result<T> = { ok: true; data: T } | Failure;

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
    // The pharmacy's own refusals: expired stock, not enough of it, a sale
    // already returned. They keep the words the till uses.
    if (error instanceof SaleError || error instanceof LedgerError || error instanceof UserError || error instanceof SettingsError) {
      return { ok: false, error: `errors.${error.code}`, code: error.code };
    }
    console.error(error);
    return { ok: false, error: "errors.unknown", code: "unknown" };
  }
}
