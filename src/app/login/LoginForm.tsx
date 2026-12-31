"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { signIn, type SignInState } from "./actions";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import { primary } from "@/app/(clinic)/_ui/styles";

export function LoginForm({ next }: { next: string }) {
  const t = useTranslations("auth");
  const [state, formAction, pending] = useActionState<SignInState, FormData>(
    signIn,
    {},
  );

  const message =
    state.error === "invalid"
      ? t("invalidCredentials")
      : state.error === "suspended"
        ? t("accountSuspended")
        : state.error === "locked"
          ? t("tooManyAttempts", { minutes: state.minutes ?? 15 })
          : null;

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />

      {message && <Alert tone="critical">{message}</Alert>}

      <Field label={t("username")}>
        <input
          name="username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          required
          autoFocus
          className={inputClass}
        />
      </Field>

      <Field label={t("password")}>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className={inputClass}
        />
      </Field>

      <button
        type="submit"
        disabled={pending}
        className={`${primary} mt-1 w-full`}
      >
        {pending ? t("signingIn") : t("signIn")}
      </button>
    </form>
  );
}
