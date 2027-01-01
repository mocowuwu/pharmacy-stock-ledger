"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatExpiry } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import type { Failure } from "@/app/(clinic)/clinic/result";
import { Refusal } from "@/app/(clinic)/_ui/parts";
import { primary } from "../../_ui/look";
import { giftBalanceAction } from "../../actions";

export function Balance({ clinic }: { clinic: string | null }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [code, setCode] = useState("");
  const [card, setCard] = useState<{ balance: number; expiresOn: string | null; expired: boolean } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <form className="m-auto flex w-full max-w-sm flex-col gap-3 pb-24" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await giftBalanceAction(code, clinic); setCard(r.ok ? r.data : null); setFailure(r.ok ? null : r); }); }}>
      <h1 className="text-2xl font-semibold">{t("clinic.gift.checkBalance")}</h1>
      <Field label={t("clinic.gift.code")}><input value={code} required maxLength={40} autoComplete="off" autoCapitalize="characters" onChange={(e) => setCode(e.target.value)} className={`font-mono tracking-wide uppercase ${inputClass}`} /></Field>
      <Refusal failure={failure} />
      <button className={primary} disabled={busy || !code.trim()}>{t("clinic.gift.check")}</button>
      <div role="status">
        {card && (
          <div className="mt-2 rounded-xl border border-rule bg-surface p-4 text-center">
            <p className="tabular text-3xl font-semibold">{formatMoney(card.balance)}</p>
            <p className={`mt-1 text-sm ${card.expired ? "text-critical" : "text-muted"}`}>{card.expiresOn ? t(card.expired ? "clinic.gift.expired" : "clinic.giftCard.until", { date: formatExpiry(card.expiresOn, locale) }) : t("clinic.giftCard.noExpiry")}</p>
          </div>
        )}
      </div>
    </form>
  );
}
