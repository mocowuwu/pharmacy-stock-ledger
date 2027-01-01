"use client";

import { useOptimistic, useTransition } from "react";
import { useTranslations } from "next-intl";
import { switchPromotionAction } from "../actions";
import { Switch } from "../../_ui/fields";

/** Running or not. One switched off keeps everything it ever did. */
export function PromotionSwitch({ id, active, name }: { id: string; active: boolean; name: string }) {
  const t = useTranslations();
  const [, start] = useTransition();
  const [on, setOn] = useOptimistic(active);
  return (
    <span className="inline-flex justify-end">
      <Switch on={on} onChange={(next) => start(async () => { setOn(next); await switchPromotionAction(id, next); })}><span className="sr-only">{t("clinic.promotion.runs", { name })}</span></Switch>
    </span>
  );
}
