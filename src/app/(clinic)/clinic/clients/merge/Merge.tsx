"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { formatMoney } from "@/lib/format/money";
import { MERGE_FIELDS, type MergeField } from "@/lib/clinic/enums";
import { mergeClientsAction } from "../../actions";
import type { Failure } from "../../result";
import { Panel, Refusal } from "../../../_ui/parts";
import { danger, plain } from "../../../_ui/styles";

type Option = {
  id: string; name: string; number: string; phone: string | null; email: string | null; visits: number; balance: number;
  /** Every detail that can differ, already in words. */
  details: Record<MergeField, string>;
};

export function Merge({ options }: { options: Option[] }) {
  const t = useTranslations();
  const router = useRouter();
  const [keep, setKeep] = useState(options[0].id);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const gone = options.find((o) => o.id !== keep)!;
  const stay = options.find((o) => o.id === keep)!;
  const [take, setTake] = useState<MergeField[]>([]);
  // Only what both have, and have differently, is a question.
  const differ = MERGE_FIELDS.filter((f) => stay.details[f] && gone.details[f] && stay.details[f] !== gone.details[f]);
  return (
    <Panel title={t("clinic.client.mergeWhich")}>
      <div className="flex flex-col gap-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {options.map((o) => (
            <label key={o.id} className={`flex cursor-pointer gap-3 rounded-md border p-3.5 text-sm ${keep === o.id ? "border-accent bg-accent-soft" : "border-rule"}`}>
              <input type="radio" name="keep" checked={keep === o.id} onChange={() => { setKeep(o.id); setTake([]); }} className="mt-0.5 h-5 w-5 accent-[var(--accent)]" />
              <span>
                <span className="block text-base font-semibold">{o.name}</span>
                <span className="tabular block text-muted">{o.number}</span>
                <span className="tabular block">{o.phone}</span><span className="block">{o.email}</span>
                <span className="block text-muted">{t("clinic.client.visitCount", { n: o.visits })} · {formatMoney(o.balance)}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="text-sm">{t("clinic.client.mergeHint", { name: `${gone.name} (${gone.number})` })}</p>
        {differ.length > 0 && (
          <fieldset>
            <legend className="mb-1 text-sm font-semibold">{t("clinic.client.mergeDetails")}</legend>
            <ul className="divide-y divide-rule rounded border border-line text-sm">
              {differ.map((f) => (
                <li key={f} className="grid grid-cols-1 gap-x-3 px-3 py-1 sm:grid-cols-[8rem_1fr_1fr] sm:items-center">
                  <span className="pt-1 text-muted">{t(`clinic.client.mergeField.${f}`)}</span>
                  {[false, true].map((other) => (
                    <label key={String(other)} className="flex min-h-11 items-center gap-2.5">
                      <input type="radio" name={`take-${f}`} checked={take.includes(f) === other} onChange={() => setTake(other ? [...take, f] : take.filter((x) => x !== f))} className="h-5 w-5 shrink-0 accent-[var(--accent)]" />
                      <span className="min-w-0 break-words">{(other ? gone : stay).details[f]}</span>
                    </label>
                  ))}
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <Refusal failure={failure} />
        <div className="flex justify-end gap-2">
          <button type="button" className={plain} onClick={() => router.back()}>{t("common.cancel")}</button>
          <button
            type="button" className={danger} disabled={busy}
            onClick={() => start(async () => {
              const result = await mergeClientsAction({ keepId: keep, mergeId: gone.id, take });
              if (result.ok) router.push(`/clinic/clients/${keep}`);
              else setFailure(result);
            })}
          >
            {t("clinic.client.merge")}
          </button>
        </div>
      </div>
    </Panel>
  );
}
