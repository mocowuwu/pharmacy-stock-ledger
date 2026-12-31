"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { changePassword, type ChangePasswordState } from "./actions";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { neutral, primary } from "@/app/(clinic)/_ui/styles";

/** `mayLeave` is false while a temporary password still has to be replaced. */
export function ChangePasswordForm({ mayLeave }: { mayLeave: boolean }) {
  const t = useTranslations("auth");
  const common = useTranslations("common");
  const [state, formAction, pending] = useActionState<ChangePasswordState, FormData>(
    changePassword,
    {},
  );

  const label: Record<string, string> = {
    wrong_current: t("invalidCredentials"),
    mismatch: t("passwordMismatch"),
    too_short: t("passwordTooShort", { min: MIN_PASSWORD_LENGTH }),
    too_common: t("passwordTooCommon"),
    same_as_username: t("passwordSameAsUsername"),
    same_as_current: t("passwordSameAsCurrent"),
  };

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {state.problems && state.problems.length > 0 && (
        <ul
          role="alert"
          className="flex list-disc flex-col gap-1 rounded-sm bg-critical-soft px-3 py-2 pl-7 text-sm text-critical"
        >
          {state.problems.map((p) => (
            <li key={p}>{label[p] ?? p}</li>
          ))}
        </ul>
      )}

      <Field label={t("currentPassword")}>
        <input
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          className={inputClass}
        />
      </Field>

      <Field label={t("newPassword")}>
        <input
          name="newPassword"
          type="password"
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          required
          className={inputClass}
        />
      </Field>

      <Field label={t("confirmPassword")}>
        <input
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          required
          className={inputClass}
        />
      </Field>

      <div className="mt-1 flex flex-wrap gap-2.5">
        <button type="submit" disabled={pending} className={`${primary} flex-1`}>{t("changePasswordTitle")}</button>
        {mayLeave && <Link href="/" className={neutral}>{common("cancel")}</Link>}
      </div>
    </form>
  );
}
