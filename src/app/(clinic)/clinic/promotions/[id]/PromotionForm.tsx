"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { PROMOTION_SCOPES, type PromotionScope } from "@/lib/clinic/enums";
import type { PromotionInput } from "@/lib/clinic/promotions";
import type { offerChoices } from "@/lib/dal/clinic/offers";
import { savePromotionAction } from "../../actions";
import { PercentInput } from "../../checkout/_parts/Discounts";
import type { Failure } from "../../result";
import { Check, MoneyInput, Radios, TimeSelect } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Panel, Refusal, SaveBar } from "../../../_ui/parts";
import { ProductSearch, TickList } from "../../../_ui/pickers";
import { outline, primary } from "../../../_ui/styles";

type Initial = Omit<PromotionInput, "id">;

export function PromotionForm({ id, copied, choices, initial, products }: {
  id: string | null;
  /** Started from one that has been used, which keeps its own terms. */
  copied: boolean;
  choices: Awaited<ReturnType<typeof offerChoices>>;
  initial: Initial | null;
  products: Array<{ id: string; name: string }>;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState<Initial>(() => ({
    name: initial?.name ?? "", percent: initial?.percent ?? true, value: initial?.value ?? 0, scope: initial?.scope ?? "all",
    afterTax: initial?.afterTax ?? false, serviceIds: initial?.serviceIds ?? [], itemIds: initial?.itemIds ?? [], packageIds: initial?.packageIds ?? [],
    employeeIds: initial?.employeeIds ?? [], categories: initial?.categories ?? [], startsOn: initial?.startsOn ?? "", endsOn: initial?.endsOn ?? "",
    fromMinute: initial?.fromMinute ?? null, toMinute: initial?.toMinute ?? null, combinable: initial?.combinable ?? true,
  }));
  const [goods, setGoods] = useState(products);
  const [limit, setLimit] = useState({
    items: form.serviceIds.length + form.itemIds.length + form.packageIds.length > 0,
    time: Boolean(form.startsOn || form.endsOn) || form.fromMinute != null, hours: form.fromMinute != null,
    clients: form.categories.length > 0, staff: form.employeeIds.length > 0,
  });
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<Initial>) => setForm((f) => ({ ...f, ...change }));
  const services = form.scope !== "products";
  const hours = limit.time && limit.hours;
  const save = () =>
    start(async () => {
      const result = await savePromotionAction({
        ...form, id,
        serviceIds: limit.items && services ? form.serviceIds : [], packageIds: limit.items && services ? form.packageIds : [],
        itemIds: limit.items && form.scope !== "services" ? form.itemIds : [],
        startsOn: limit.time ? form.startsOn || null : null, endsOn: limit.time ? form.endsOn || null : null,
        fromMinute: hours ? (form.fromMinute ?? 540) : null, toMinute: hours ? (form.toMinute ?? 1020) : null,
        categories: limit.clients ? form.categories : [], employeeIds: limit.staff ? form.employeeIds : [],
        afterTax: !form.percent && form.afterTax,
      });
      if (result.ok) router.push("/clinic/promotions");
      else setFailure(result);
    });
  const inset = "flex flex-col gap-4 pt-1 pb-3 pl-7";

  return (
    <>
      <p className="flex items-center gap-2 rounded-sm bg-fill px-3 py-2 text-sm"><Icon name="info" size={18} className="shrink-0 text-accent" /> {t(copied ? "clinic.promotion.copiedHint" : "clinic.promotion.fixedHint")}</p>
      <Panel title={t("clinic.client.basic")}>
        <div className="flex flex-col gap-3 px-5 pt-1 pb-4">
          <div className="sm:max-w-sm"><Field label={t("common.name")} required hint={t("clinic.promotion.nameHint")}><input value={form.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} className={inputClass} /></Field></div>
          <fieldset>
            <legend className="mb-1 text-xs text-muted">{t("clinic.promotion.what")}<span className="text-critical">*</span></legend>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {t("clinic.promotion.clientsGet")}
              <span className="flex w-28">
                {form.percent
                  ? <PercentInput key="percent" bps={form.value} label={t("clinic.promotion.offer")} onChange={(value) => set({ value })} />
                  : <MoneyInput key="amount" value={form.value || null} label={t("clinic.promotion.offer")} onChange={(v) => set({ value: v ?? 0 })} />}
              </span>
              <select value={form.percent ? "percent" : "amount"} aria-label={t("clinic.checkout.discountBy")} onChange={(e) => set({ percent: e.target.value === "percent", value: 0 })} className={inputBase}>
                <option value="percent">{t("clinic.promotion.percentOff")}</option><option value="amount">{t("clinic.promotion.amountOff")}</option>
              </select>
              <select value={form.scope} aria-label={t("clinic.promotion.appliesTo")} onChange={(e) => set({ scope: e.target.value as PromotionScope })} className={`${inputBase} min-w-0`}>
                {PROMOTION_SCOPES.map((s) => <option key={s} value={s}>{t(`clinic.promotion.scope.${s}`)}</option>)}
              </select>
            </div>
          </fieldset>
          <div>
            <Check checked={limit.items} onChange={(items) => setLimit({ ...limit, items })}>{t("clinic.promotion.onlySome")}</Check>
            {limit.items && (
              <div className={inset}>
                {services && <div><p className="mb-1 text-xs text-muted">{t("clinic.nav.services")}</p><TickList label={t("clinic.nav.services")} options={choices.services} value={form.serviceIds} onChange={(serviceIds) => set({ serviceIds })} /></div>}
                {services && choices.packages.length > 0 && <div><p className="mb-1 text-xs text-muted">{t("clinic.nav.packages")}</p><TickList label={t("clinic.nav.packages")} options={choices.packages} value={form.packageIds} onChange={(packageIds) => set({ packageIds })} /></div>}
                {form.scope !== "services" && (
                  <div>
                    <p className="mb-1 text-xs text-muted">{t("clinic.promotion.products")}</p>
                    <ProductSearch onPick={(p) => { if (!form.itemIds.includes(p.id)) { set({ itemIds: [...form.itemIds, p.id] }); setGoods([...goods, p]); } }} />
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {form.itemIds.map((itemId) => (
                        <li key={itemId}><button type="button" className={outline} onClick={() => set({ itemIds: form.itemIds.filter((x) => x !== itemId) })}>{goods.find((g) => g.id === itemId)?.name ?? "–"} <Icon name="close" size={16} /></button></li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            <Check checked={limit.time} onChange={(time) => setLimit({ ...limit, time })}>{t("clinic.promotion.limitTime")}</Check>
            <p className="pl-7 text-xs text-muted">{t("clinic.promotion.limitTimeHint")}</p>
            {limit.time && (
              <div className={`${inset} pt-3!`}>
                <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
                  <Field label={t("clinic.book.from")}><input type="date" value={form.startsOn ?? ""} onChange={(e) => set({ startsOn: e.target.value })} className={inputClass} /></Field>
                  <Field label={t("clinic.book.to")}><input type="date" value={form.endsOn ?? ""} onChange={(e) => set({ endsOn: e.target.value })} className={inputClass} /></Field>
                </div>
                <Check checked={limit.hours} onChange={(on) => setLimit({ ...limit, hours: on })}>{t("clinic.promotion.limitHours")}</Check>
                {limit.hours && (
                  <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
                    <Field label={t("clinic.book.from")}><TimeSelect value={form.fromMinute ?? 540} step={30} label={t("clinic.book.from")} onChange={(fromMinute) => set({ fromMinute })} /></Field>
                    <Field label={t("clinic.book.to")}><TimeSelect value={form.toMinute ?? 1020} step={30} label={t("clinic.book.to")} onChange={(toMinute) => set({ toMinute })} /></Field>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </Panel>
      <Panel title={t("clinic.promotion.who")}>
        <div className="px-5 pb-4">
          <Radios
            label={t("clinic.promotion.who")} value={limit.clients ? "some" : "all"} onChange={(v) => setLimit({ ...limit, clients: v === "some" })}
            options={[{ value: "all", label: t("clinic.promotion.allClients") }, { value: "some", label: t("clinic.promotion.limitClients") }]}
          />
          {limit.clients && <div className="pl-7"><TickList label={t("clinic.client.category")} options={choices.categories.map((name) => ({ id: name, name }))} value={form.categories} onChange={(categories) => set({ categories })} /></div>}
        </div>
      </Panel>
      <Panel title={t("clinic.promotion.advanced")}>
        <div className="px-5 pb-4 text-sm">
          <Check checked={!form.combinable} onChange={(alone) => set({ combinable: !alone })}>{t("clinic.promotion.alone")}</Check>
          {!form.percent && (
            <label className="my-1.5 flex flex-wrap items-center gap-2">
              {t("clinic.promotion.apply")}
              <select value={form.afterTax ? "after" : "before"} onChange={(e) => set({ afterTax: e.target.value === "after" })} className={inputBase}>
                <option value="before">{t("clinic.promotion.beforeTax")}</option><option value="after">{t("clinic.promotion.afterTax")}</option>
              </select>
            </label>
          )}
          <p className="mt-2">{t("clinic.promotion.limitWho")}</p>
          <Radios
            label={t("clinic.promotion.limitWho")} value={limit.staff ? "some" : "all"} onChange={(v) => setLimit({ ...limit, staff: v === "some" })}
            options={[{ value: "all", label: t("clinic.promotion.allStaff") }, { value: "some", label: t("clinic.promotion.someStaff") }]}
          />
          {limit.staff && <div className="pl-7"><TickList label={t("clinic.nav.employees")} options={choices.employees} value={form.employeeIds} onChange={(employeeIds) => set({ employeeIds })} /></div>}
        </div>
      </Panel>
      <Refusal failure={failure} />
      <SaveBar><button type="button" className={primary} disabled={busy || !form.name.trim() || form.value <= 0} onClick={save}>{t("common.save")}</button></SaveBar>
    </>
  );
}
