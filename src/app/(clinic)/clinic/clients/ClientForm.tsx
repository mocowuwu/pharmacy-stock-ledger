"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import type { ClientInput } from "@/lib/clinic/clients";
import { saveClientAction } from "../actions";
import type { Failure } from "../result";
import { ClientPicker, type PickedClient } from "../../_ui/ClientPicker";
import { Check } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Panel, Refusal, SaveBar } from "../../_ui/parts";
import { iconButton, neutral, outline, primary, plain } from "../../_ui/styles";
import { formatRateBps } from "@/lib/format/money";
import { PercentInput } from "../checkout/_parts/Discounts";

/** Words the clinic already uses, offered while typing: two spellings are two categories. */
type Named = Array<{ id: string; name: string }>;
type Level = { id: string; name: string; serviceDiscountBps: number; productDiscountBps: number; off: boolean };
type Words = { categories: string[]; sources: string[]; discountable: { service: Named; product: Named }; levels: Level[] };

export function ClientForm({ id, initial, referrer, words, mayPrice, mayNumber }: {
  id: string | null; initial: ClientInput; referrer: PickedClient | null; words: Words;
  mayPrice: boolean;
  /** Only a manager gives a client a number of their own. */
  mayNumber: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState<ClientInput>(initial);
  const [referred, setReferred] = useState(referrer);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = (allowDuplicate: boolean) =>
    start(async () => {
      const result = await saveClientAction({ ...form, referredBy: referred?.id ?? null, id, allowDuplicate });
      if (result.ok) router.push(`/clinic/clients/${result.data.id}`);
      else setFailure(result);
    });
  const text = (key: "firstName" | "lastName" | "phone" | "email" | "address" | "city" | "category" | "heardFrom" | "birthday" | "province" | "postalCode" | "gender" | "clientNumber" | "discountNote", type = "text", required = false, list?: string) => (
    <Field label={t(`clinic.client.${key}`)} required={required}>
      <input type={type} list={list} value={form[key] ?? ""} maxLength={300} autoComplete="off" onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputClass} />
    </Field>
  );
  const rates = form.categoryDiscounts ?? [];
  const setRates = (categoryDiscounts: NonNullable<ClientInput["categoryDiscounts"]>) => setForm({ ...form, categoryDiscounts });
  const rate = (i: number, change: Partial<(typeof rates)[number]>) => setRates(rates.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const { discountable } = words;
  const kinds = [["service", "serviceCategories"], ["product", "productCategories"]] as const;
  const grid = "grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-3";
  return (
    <>
      <Panel title={t("clinic.client.basic")}>
        <div className={grid}>
          {text("firstName", "text", true)}{text("lastName")}
          {mayNumber ? text("clientNumber") : <span className="max-sm:hidden" />}
          {text("phone", "tel")}{text("email", "email")}{text("birthday", "date")}
          <Field label={t("clinic.client.gender")}>
            <select value={form.gender ?? ""} onChange={(e) => setForm({ ...form, gender: e.target.value })} className={inputClass}>
              <option value="">–</option>
              {(["female", "male", "other"] as const).map((g) => <option key={g} value={g}>{t(`clinic.client.genders.${g}`)}</option>)}
            </select>
          </Field>
          {text("category", "text", false, "client-categories")}{text("heardFrom", "text", false, "client-sources")}
          <datalist id="client-categories">{words.categories.map((w) => <option key={w} value={w} />)}</datalist>
          <datalist id="client-sources">{words.sources.map((w) => <option key={w} value={w} />)}</datalist>
        </div>
      </Panel>
      <Panel title={t("clinic.client.address")}>
        <div className={grid}>
          <div className="sm:col-span-3">{text("address")}</div>
          {text("city")}{text("province")}{text("postalCode")}
        </div>
      </Panel>
      {mayPrice && (
        <Panel title={t("clinic.client.discount")}>
          <p className="px-5 pb-2.5 text-sm text-muted">{t("clinic.client.discountHint")}</p>
          <div className={grid}>
            {words.levels.some((l) => !l.off || l.id === form.discountLevelId) && (
              <div className="sm:col-span-3 sm:max-w-sm">
                <Field label={t("clinic.client.discountLevel")}>
                  <select value={form.discountLevelId ?? ""} onChange={(e) => setForm({ ...form, discountLevelId: e.target.value })} className={inputClass}>
                    <option value="">{t("clinic.client.noDiscountLevel")}</option>
                    {words.levels.filter((l) => !l.off || l.id === form.discountLevelId).map((l) => (
                      <option key={l.id} value={l.id}>{t(l.off ? "clinic.client.levelOff" : "clinic.client.levelOption", { name: l.name, services: formatRateBps(l.serviceDiscountBps), products: formatRateBps(l.productDiscountBps) })}</option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
            <Field label={t("clinic.client.offServices")}><PercentInput bps={form.serviceDiscountBps ?? 0} label={t("clinic.client.offServices")} onChange={(serviceDiscountBps) => setForm({ ...form, serviceDiscountBps })} /></Field>
            <Field label={t("clinic.client.offProducts")}><PercentInput bps={form.productDiscountBps ?? 0} label={t("clinic.client.offProducts")} onChange={(productDiscountBps) => setForm({ ...form, productDiscountBps })} /></Field>
            {text("discountNote")}
          </div>
          {discountable.service.length + discountable.product.length > 0 && (
            <div className="px-5 pb-3">
              <p className="pb-1 text-sm font-medium">{t("clinic.client.categoryDiscounts")}</p>
              <p className="pb-2.5 text-sm text-muted">{t("clinic.client.categoryHint")}</p>
              <ul className="flex flex-col gap-2">
                {rates.map((r, i) => {
                  const name = discountable[r.kind].find((c) => c.id === r.categoryId)?.name ?? t("clinic.client.chooseCategory");
                  return (
                    <li key={i} className="flex max-w-lg gap-2">
                      <select
                        value={r.categoryId ? `${r.kind}:${r.categoryId}` : ""} aria-label={t("clinic.client.chooseCategory")} className={`${inputBase} min-w-0 flex-1`}
                        onChange={(e) => { const [kind, categoryId = ""] = e.target.value.split(":"); rate(i, { kind: kind === "product" ? "product" : "service", categoryId }); }}
                      >
                        <option value="">{t("clinic.client.chooseCategory")}</option>
                        {kinds.map(([kind, label]) => discountable[kind].length > 0 && (
                          <optgroup key={kind} label={t(`clinic.client.${label}`)}>
                            {discountable[kind].map((c) => <option key={c.id} value={`${kind}:${c.id}`} disabled={rates.some((x, j) => j !== i && x.kind === kind && x.categoryId === c.id)}>{c.name}</option>)}
                          </optgroup>
                        ))}
                      </select>
                      <div className="w-24 shrink-0"><PercentInput bps={r.bps} label={name} onChange={(bps) => rate(i, { bps })} /></div>
                      <button type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name })} onClick={() => setRates(rates.filter((_, j) => j !== i))}><Icon name="trash" size={18} /></button>
                    </li>
                  );
                })}
              </ul>
              <button type="button" className={`${plain} -ml-2`} onClick={() => setRates([...rates, { kind: "service", categoryId: "", bps: 0 }])}><Icon name="plus" size={18} /> {t("clinic.client.addCategory")}</button>
            </div>
          )}
        </Panel>
      )}
      <Panel title={t("clinic.client.keyDates")}>
        <div className="px-5 pb-3">
          <ul className="flex flex-col gap-2">
            {(form.keyDates ?? []).map((d, i) => (
              <li key={i} className="flex max-w-lg gap-2">
                <input value={d.label} maxLength={80} placeholder={t("clinic.client.keyDateWhat")} aria-label={t("clinic.client.keyDateWhat")} onChange={(e) => setForm({ ...form, keyDates: form.keyDates!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} className={inputClass} />
                <input type="date" value={d.day} aria-label={t("common.date")} onChange={(e) => setForm({ ...form, keyDates: form.keyDates!.map((x, j) => (j === i ? { ...x, day: e.target.value } : x)) })} className={`${inputBase} w-40`} />
                <button type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name: d.label })} onClick={() => setForm({ ...form, keyDates: form.keyDates!.filter((_, j) => j !== i) })}><Icon name="trash" size={18} /></button>
              </li>
            ))}
          </ul>
          <button type="button" className={`${plain} -ml-2`} onClick={() => setForm({ ...form, keyDates: [...(form.keyDates ?? []), { label: "", day: "" }] })}><Icon name="plus" size={18} /> {t("clinic.client.addKeyDate")}</button>
        </div>
      </Panel>
      <Panel title={t("clinic.client.contact")}>
        <div className={grid}>
          <Field label={t("clinic.client.remindBy")}>
            <select value={form.remindBy} onChange={(e) => setForm({ ...form, remindBy: e.target.value as ClientInput["remindBy"] })} className={inputClass}>
              {(["whatsapp", "email", "none"] as const).map((c) => <option key={c} value={c}>{t(`clinic.channel.${c}`)}</option>)}
            </select>
          </Field>
          <div className="sm:col-span-2"><ClientPicker label={<span className="text-xs text-muted">{t("clinic.client.referredBy")}</span>} value={referred} onChange={setReferred} canAdd={false} /></div>
          <div className="sm:col-span-3"><Check checked={form.promoOptIn ?? false} onChange={(promoOptIn) => setForm({ ...form, promoOptIn })}>{t("clinic.client.promo")}</Check></div>
        </div>
      </Panel>
      <Refusal failure={failure} />
      <SaveBar>
        <button type="button" className={neutral} onClick={() => router.back()}>{t("common.cancel")}</button>
        {failure?.code === "client_phone_exists" && <button type="button" className={outline} disabled={busy} onClick={() => save(true)}>{t("clinic.client.addAnyway")}</button>}
        <button type="button" className={primary} disabled={busy || !form.firstName.trim()} onClick={() => save(false)}>{t("common.save")}</button>
      </SaveBar>
    </>
  );
}
