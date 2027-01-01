"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { PlanInput } from "@/lib/clinic/memberships";
import { formatMoney } from "@/lib/format/money";
import { archivePlanAction, savePlanAction } from "../../../actions";
import { PercentInput } from "../../../checkout/_parts/Discounts";
import type { Failure } from "../../../result";
import { Combo } from "../../../../_ui/Combo";
import { Check, CountInput, MoneyInput } from "../../../../_ui/fields";
import { Icon } from "../../../../_ui/icons";
import { Records } from "../../../../_ui/lists";
import { Panel, Refusal, SaveBar } from "../../../../_ui/parts";
import { danger, iconButton, outline, primary } from "../../../../_ui/styles";

type Service = { id: string; code: string; name: string; price: number };

export function PlanForm({ services, initial, archived }: { services: Service[]; initial: (PlanInput & { id: string }) | null; archived: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState<PlanInput>(() => ({
    id: initial?.id ?? null, code: initial?.code ?? "", name: initial?.name ?? "", price: initial?.price ?? 0, everyMonths: initial?.everyMonths ?? 1,
    taxable: initial?.taxable ?? true, serviceDiscountBps: initial?.serviceDiscountBps ?? 0, productDiscountBps: initial?.productDiscountBps ?? 0,
    comment: initial?.comment ?? "", services: initial?.services ?? [],
  }));
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<PlanInput>) => setForm((f) => ({ ...f, ...change }));
  const line = (serviceId: string, change: Partial<PlanInput["services"][number]>) => set({ services: form.services.map((s) => (s.serviceId === serviceId ? { ...s, ...change } : s)) });
  const run = (work: () => Promise<{ ok: true } | Failure>) => start(async () => { const r = await work(); if (r.ok) router.push("/clinic/memberships/plans"); else setFailure(r); });
  return (
    <>
      <Panel title={t("clinic.client.basic")}>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-6">
          <div className="sm:col-span-4"><Field label={t("clinic.membership.name")} required><input value={form.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} className={inputClass} /></Field></div>
          <div className="sm:col-span-2"><Field label={t("clinic.idCode")}><input value={form.code ?? ""} maxLength={20} onChange={(e) => set({ code: e.target.value })} className={inputClass} /></Field></div>
          <div className="sm:col-span-2"><Field label={t("common.price")} required><MoneyInput value={form.price || null} label={t("common.price")} onChange={(v) => set({ price: v ?? 0 })} /></Field></div>
          <div className="sm:col-span-4">
            <Field label={t("clinic.membership.billEvery")} required>
              <span className="flex items-center gap-2 text-sm"><CountInput value={form.everyMonths} min={1} max={60} className="w-24" label={t("clinic.membership.everyMonths")} onChange={(everyMonths) => set({ everyMonths })} /> {t("clinic.months")}</span>
            </Field>
          </div>
          <div className="sm:col-span-6"><Field label={t("clinic.giftCard.comment")}><textarea rows={2} value={form.comment ?? ""} maxLength={500} onChange={(e) => set({ comment: e.target.value })} className={inputClass} /></Field></div>
          <div className="sm:col-span-6"><Check checked={form.taxable} onChange={(taxable) => set({ taxable })}>{t("clinic.service.taxable")}</Check></div>
        </div>
      </Panel>
      <Panel title={t("clinic.checkout.discount")}>
        <p className="px-5 pb-2.5 text-sm">{t("clinic.membership.discountHint")}</p>
        <div className="grid grid-cols-2 gap-x-4 px-5 pb-5 sm:grid-cols-3">
          <Field label={t("clinic.membership.productDiscount")}><PercentInput bps={form.productDiscountBps} label={t("clinic.membership.productDiscount")} onChange={(productDiscountBps) => set({ productDiscountBps })} /></Field>
          <Field label={t("clinic.membership.serviceDiscount")}><PercentInput bps={form.serviceDiscountBps} label={t("clinic.membership.serviceDiscount")} onChange={(serviceDiscountBps) => set({ serviceDiscountBps })} /></Field>
        </div>
      </Panel>
      <Panel title={t("clinic.nav.services")}>
        <p className="px-5 pb-2.5 text-sm">{t("clinic.membership.includedHint")}</p>
        <div className="max-w-sm px-5 pb-1">
          <Combo
            grey label={t("clinic.membership.findService")} placeholder={t("clinic.membership.findService")}
            options={services.filter((s) => !form.services.some((x) => x.serviceId === s.id)).map((s) => ({ id: s.id, name: s.name, end: formatMoney(s.price) }))}
            onPick={(s) => set({ services: [...form.services, { serviceId: s.id, qty: 1, commission: 0 }] })}
          />
        </div>
        <Records
          columns={[{ label: t("common.name") }, { label: t("clinic.idCode") }, { label: t("common.price"), end: true }, { label: t("clinic.membership.numberOf") }, { label: t("clinic.membership.commissionPer") }, { label: "", end: true }]}
          rows={form.services.map((s) => {
            const service = services.find((x) => x.id === s.serviceId);
            const name = service?.name ?? "–";
            return {
              key: s.serviceId,
              cells: [
                name, service?.code ?? "", <span key="p" className="tabular">{formatMoney(service?.price ?? 0)}</span>,
                <span key="q" className="flex items-center gap-2"><CountInput value={s.qty} className="w-20" label={`${t("clinic.membership.numberOf")}: ${name}`} onChange={(qty) => line(s.serviceId, { qty })} />{s.qty === 0 && <span className="text-xs text-muted">{t("clinic.membership.unlimited")}</span>}</span>,
                <MoneyInput key="c" className="w-28" value={s.commission || null} label={`${t("clinic.membership.commissionPer")}: ${name}`} onChange={(v) => line(s.serviceId, { commission: v ?? 0 })} />,
                <button key="x" type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name })} onClick={() => set({ services: form.services.filter((x) => x !== s) })}><Icon name="trash" size={18} /></button>,
              ],
            };
          })}
          empty={t("clinic.membership.noServices")}
        />
      </Panel>
      {initial && <p className="text-sm text-muted">{t("clinic.membership.editHint")}</p>}
      <Refusal failure={failure} />
      <SaveBar>
        {initial && <button type="button" className={archived ? outline : danger} disabled={busy} onClick={() => run(() => archivePlanAction(initial.id, !archived))}>{t(archived ? "clinic.client.restore" : "clinic.catalogue.archive")}</button>}
        <button type="button" className={primary} disabled={busy || !form.name.trim() || form.price <= 0} onClick={() => run(() => savePlanAction(form))}>{t("common.save")}</button>
      </SaveBar>
    </>
  );
}
