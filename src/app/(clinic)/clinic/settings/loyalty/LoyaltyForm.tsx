"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { REWARD_KINDS, type RewardKind } from "@/lib/clinic/enums";
import type { ClinicOptions } from "@/lib/clinic/options";
import type { readLoyalty } from "@/lib/dal/clinic/offers";
import { archiveRewardAction, saveRewardAction } from "../../actions";
import type { Failure } from "../../result";
import { CountInput, MoneyInput, Switch } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Records } from "../../../_ui/lists";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel, Refusal } from "../../../_ui/parts";
import { ProductSearch } from "../../../_ui/pickers";
import { iconButton, plain, primary } from "../../../_ui/styles";

const MOST = 1_000_000;

export function LoyaltyForm({ rules, rewards, services }: {
  rules: ClinicOptions["loyalty"];
  rewards: Awaited<ReturnType<typeof readLoyalty>>["rewards"];
  services: Array<{ id: string; name: string }>;
}) {
  const t = useTranslations();
  return (
    <>
      <Rewards rewards={rewards} services={services} />
      <OptionForm section="loyalty" initial={rules}>
        {(value, set) => {
          const earning = (kind: "service" | "product") => {
            const per = value[`${kind}Per`];
            const label = t(`clinic.loyalty.earn.${kind}`);
            return (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 py-1 text-sm">
                <input type="checkbox" checked={per > 0} aria-label={label} onChange={(e) => set({ [`${kind}Per`]: e.target.checked ? 100_000 : 0 })} className="h-5 w-5 shrink-0 accent-[var(--accent)]" />
                {t.rich("clinic.loyalty.earnLine", {
                  points: () => <CountInput key="n" value={value[`${kind}Points`]} min={1} max={MOST} className="w-20" disabled={per === 0} label={`${label}: ${t("clinic.loyalty.pointsLabel")}`} onChange={(n) => set({ [`${kind}Points`]: n })} />,
                  per: () => <MoneyInput key="p" className="w-32" value={per || null} label={`${label}: ${t("clinic.loyalty.forEvery")}`} onChange={(v) => set({ [`${kind}Per`]: v ?? 0 })} />,
                  what: () => t(`clinic.loyalty.spentOn.${kind}`),
                })}
              </div>
            );
          };
          return (
            <Panel title={t("clinic.loyalty.earning")} actions={<Switch on={value.enabled} onChange={(enabled) => set({ enabled })}>{t("clinic.loyalty.enable")}</Switch>} className="order-first">
              <div className={`px-5 pt-1 pb-5 ${value.enabled ? "" : "opacity-60"}`}>
                {earning("service")}
                {earning("product")}
                <div className="mt-2 max-w-60">
                  <Field label={t("clinic.loyalty.referral")} hint={t("clinic.loyalty.referralHint")}>
                    <CountInput value={value.referralPoints} max={MOST} label={t("clinic.loyalty.referral")} onChange={(referralPoints) => set({ referralPoints })} />
                  </Field>
                </div>
              </div>
            </Panel>
          );
        }}
      </OptionForm>
    </>
  );
}

function Rewards({ rewards, services }: { rewards: Awaited<ReturnType<typeof readLoyalty>>["rewards"]; services: Array<{ id: string; name: string }> }) {
  const t = useTranslations();
  const [tab, setTab] = useState<RewardKind>("discount");
  const [adding, setAdding] = useState(false);
  const [busy, start] = useTransition();
  return (
    <Panel title={t("clinic.loyalty.rewards")}>
      <div role="tablist" aria-label={t("clinic.loyalty.rewards")} className="flex overflow-x-auto border-b border-rule px-3">
        {REWARD_KINDS.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setAdding(false); }} className={`min-h-11 border-b-2 px-3.5 text-sm whitespace-nowrap ${tab === k ? "border-accent text-accent" : "border-transparent text-muted hover:text-foreground"}`}>{t(`clinic.loyalty.kind.${k}`)}</button>
        ))}
      </div>
      <Records
        columns={[{ label: t(`clinic.loyalty.what.${tab}`) }, { label: t("clinic.loyalty.needed"), end: true }, { label: "", end: true }]}
        rows={rewards.filter((r) => r.kind === tab).map((r) => ({
          key: r.id,
          cells: [
            r.name, <span key="n" className="tabular">{t("clinic.loyalty.points", { n: r.points })}</span>,
            <button key="x" type="button" className={iconButton} disabled={busy} aria-label={t("clinic.checkout.remove", { name: r.name })} onClick={() => start(async () => void (await archiveRewardAction(r.id)))}><Icon name="trash" size={18} /></button>,
          ],
        }))}
        empty={t("clinic.loyalty.noRewards")}
      />
      {adding
        ? <AddReward key={`${tab}-${rewards.length}`} kind={tab} services={services} onDone={() => setAdding(false)} />
        : <div className="border-t border-rule px-3 py-1.5"><button type="button" className={plain} onClick={() => setAdding(true)}><Icon name="plus" size={18} /> {t(`clinic.loyalty.addNew.${tab}`)}</button></div>}
    </Panel>
  );
}

function AddReward({ kind, services, onDone }: { kind: RewardKind; services: Array<{ id: string; name: string }>; onDone: () => void }) {
  const t = useTranslations();
  const [amount, setAmount] = useState<number | null>(null);
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [item, setItem] = useState<{ id: string; name: string } | null>(null);
  const [needed, setNeeded] = useState(100);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const ready = needed > 0 && (kind === "discount" ? Boolean(amount) : kind === "service" ? serviceId !== "" : item != null);
  return (
    <div className="flex flex-col gap-3 border-t border-rule px-5 py-3">
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_8rem_auto]">
        {kind === "discount" && <Field label={t("clinic.loyalty.worth")}><MoneyInput value={amount} label={t("clinic.loyalty.worth")} onChange={setAmount} /></Field>}
        {kind === "service" && <Field label={t("clinic.loyalty.what.service")}><select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className={inputClass}>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
        {kind === "product" && (item
          ? <div className={`flex items-center gap-2 text-sm ${inputBase}`}><span className="min-w-0 flex-1 truncate">{item.name}</span><button type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name: item.name })} onClick={() => setItem(null)}><Icon name="close" size={18} /></button></div>
          : <ProductSearch onPick={setItem} />)}
        <Field label={t("clinic.loyalty.needed")}><CountInput value={needed} min={1} max={MOST} label={t("clinic.loyalty.needed")} onChange={setNeeded} /></Field>
        <span className="flex gap-1">
          <button
            type="button" className={primary} disabled={busy || !ready}
            onClick={() => start(async () => {
              const r = await saveRewardAction({ kind, points: needed, amount: kind === "discount" ? amount : null, serviceId: kind === "service" ? serviceId : null, itemId: kind === "product" ? item!.id : null });
              if (r.ok) onDone(); else setFailure(r);
            })}
          >
            {t("clinic.checkout.add")}
          </button>
          <button type="button" className={plain} onClick={onDone}>{t("common.cancel")}</button>
        </span>
      </div>
      <Refusal failure={failure} />
    </div>
  );
}
