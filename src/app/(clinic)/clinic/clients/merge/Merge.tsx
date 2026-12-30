"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { formatMoney } from "@/lib/format/money";
import { mergeClientsAction } from "../../actions";
import type { Failure } from "../../result";
import { danger, Panel, plain, Refusal } from "../../../_ui/parts";

type Option = { id: string; name: string; number: string; phone: string | null; email: string | null; visits: number; balance: number };

export function Merge({ options }: { options: Option[] }) {
  const t = useTranslations();
  const router = useRouter();
  const [keep, setKeep] = useState(options[0].id);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const gone = options.find((o) => o.id !== keep)!;
  return (
    <Panel title={t("clinic.client.mergeWhich")}>
      <div className="flex flex-col gap-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {options.map((o) => (
            <label key={o.id} className={`flex cursor-pointer gap-3 rounded-md border p-3.5 text-sm ${keep === o.id ? "border-accent bg-accent-soft" : "border-rule"}`}>
              <input type="radio" name="keep" checked={keep === o.id} onChange={() => setKeep(o.id)} className="mt-0.5 h-5 w-5 accent-[var(--accent)]" />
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
        <Refusal failure={failure} />
        <div className="flex justify-end gap-2">
          <button type="button" className={plain} onClick={() => router.back()}>{t("common.cancel")}</button>
          <button
            type="button" className={danger} disabled={busy}
            onClick={() => start(async () => {
              const result = await mergeClientsAction({ keepId: keep, mergeId: gone.id });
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
