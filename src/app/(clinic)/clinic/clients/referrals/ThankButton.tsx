"use client";

import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { thankReferralAction } from "../../actions";
import { outline } from "../../../_ui/styles";

export function ThankButton({ clientId }: { clientId: string }) {
  const t = useTranslations();
  const [busy, start] = useTransition();
  return <button type="button" className={outline} disabled={busy} onClick={() => start(async () => void (await thankReferralAction(clientId)))}>{t("clinic.referral.markDone")}</button>;
}
