"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { itemOrderingAction } from "../../actions";
import { YesNo } from "../../../_ui/fields";
import { SaveLine } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { outline } from "../../../_ui/styles";

/** Whether the clinic is told to order this, and not before when. */
export function Ordering({ itemId, today, facts, order, ...kept }: { itemId: string; today: string; facts: string; order: string; auto: boolean; holdUntil: string | null }) {
  const t = useTranslations();
  const [auto, setAuto] = useState(kept.auto);
  const [until, setUntil] = useState(kept.holdUntil && kept.holdUntil > today ? kept.holdUntil : "");
  const [saved, setSaved] = useState({ auto, until });
  return (
    <>
      <Panel title={t("clinic.product.ordering")} actions={<Link href={order} className={outline}>{t("clinic.product.order")}</Link>}>
        <div className="flex flex-col gap-3 px-5 pt-1 pb-5">
          {facts && <p className="text-sm text-muted">{facts}</p>}
          <YesNo on={auto} onChange={setAuto}>{t("clinic.order.auto")}</YesNo>
          <div className="sm:w-64"><Field label={t("clinic.order.holdUntil")} hint={t("clinic.order.holdHint")}><input type="date" min={today} value={until} onChange={(e) => setUntil(e.target.value)} className={inputClass} /></Field></div>
        </div>
      </Panel>
      <SaveLine dirty={auto !== saved.auto || until !== saved.until} save={() => itemOrderingAction({ itemId, auto, holdUntil: until || null })} onSaved={() => setSaved({ auto, until })} />
    </>
  );
}
