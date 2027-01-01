"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import type { ServiceInput } from "@/lib/clinic/catalogue";
import type { readServiceForm } from "@/lib/dal/clinic/catalogue";
import { formatMoney, formatRateBps } from "@/lib/format/money";
import { archiveAction, saveServiceAction, searchSuppliesAction } from "../../actions";
import { PercentInput } from "../../checkout/_parts/Discounts";
import type { Failure } from "../../result";
import { Check, ColorField, MinutesInput, MoneyInput } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Panel, Refusal, SaveBar } from "../../../_ui/parts";
import { danger, iconButton, outline, plain, primary } from "../../../_ui/styles";
import { AddFrom, CountedList } from "../../../_ui/pickers";

type Data = Awaited<ReturnType<typeof readServiceForm>>;
type Supply = { itemId: string; name: string; unit: string; qty: number };
type Form = Required<Omit<ServiceInput, "consumables" | "price" | "prepaidOffers">> & { price: number | null; prepaidOffers: Array<{ qty: number; price: number | null }> };

/** A service from top to bottom: what it is, who and where, what it costs and what it uses. */
export function ServiceForm({ data }: { data: Data }) {
  const t = useTranslations();
  const router = useRouter();
  const s = data.service;
  const [form, setForm] = useState<Form>({
    id: s?.id ?? null, code: s?.code ?? "", name: s?.name ?? "", clientDescription: s?.clientDescription ?? "",
    categoryId: s?.categoryId ?? data.categories[0]?.id ?? "", price: s?.price ?? null, durationMinutes: s?.durationMinutes ?? 60, days: s?.days ?? 1,
    taxable: s?.taxable ?? true, depositMode: s?.depositMode ?? "none", depositValue: s?.depositValue ?? 0, onlineBookable: s?.onlineBookable ?? false, video: s?.video ?? false,
    employeeIds: data.employeeIds, resourceIds: data.resourceIds, branchIds: data.branchIds, setupMinutes: s?.setupMinutes ?? 0, processingMinutes: s?.processingMinutes ?? 0,
    color: s?.color ?? null, backbar: s?.backbar ?? 0, backbarAfter: s?.backbarAfter ?? false, bonus: s?.bonus ?? 0,
    prepaidOffers: s?.prepaidOffers ?? [], terms: data.terms, taxIds: data.taxIds, commission: data.commission,
  });
  const [recipe, setRecipe] = useState<Supply[]>(data.recipe);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<Form>) => setForm({ ...form, ...change });
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
  const nameOf = (id: string) => data.people.find((p) => p.id === id)?.name ?? "";
  const save = () =>
    start(async () => {
      const result = await saveServiceAction({
        ...form, price: form.price ?? 0, prepaidOffers: form.prepaidOffers.map((o) => ({ qty: o.qty, price: o.price ?? 0 })),
        consumables: recipe.map(({ itemId, qty }) => ({ itemId, qty })),
      });
      if (result.ok) router.push("/clinic/services");
      else setFailure(result);
    });
  const people = (title: string, hint: string, rows: Array<{ id: string; name: string }>, key: "employeeIds" | "resourceIds" | "branchIds") => (
    <Panel title={title}>
      <div className="px-5 pb-4">
        <p className="mb-1 text-sm text-muted">{hint}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2">{rows.map((r) => <Check key={r.id} checked={form[key].includes(r.id)} onChange={(on) => set({ [key]: toggle(form[key], r.id, on) })}>{r.name}</Check>)}</div>
        {rows.length === 0 && <p className="text-sm text-faint">{t("clinic.service.nothingToPick")}</p>}
      </div>
    </Panel>
  );
  const term = (userId: string, change: Partial<Form["terms"][number]>) => set({ terms: form.terms.map((x) => (x.userId === userId ? { ...x, ...change } : x)) });
  return (
    <>
      <Panel title={t("clinic.client.basic")}>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-2">
          <Field label={t("clinic.service.name")} required><input value={form.name} maxLength={160} onChange={(e) => set({ name: e.target.value })} className={inputClass} /></Field>
          <Field label={t("clinic.service.code")} required hint={t("clinic.service.codeHint")}><input value={form.code} maxLength={20} onChange={(e) => set({ code: e.target.value })} className={`uppercase ${inputClass}`} /></Field>
          <Field label={t("clinic.service.category")} required>
            <select value={form.categoryId} onChange={(e) => set({ categoryId: e.target.value })} className={inputClass}>
              {data.categories.length === 0 && <option value="">{t("clinic.service.noCategory")}</option>}
              {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label={t("clinic.service.minutes")} required><MinutesInput value={form.durationMinutes} label={t("clinic.service.minutes")} onChange={(durationMinutes) => set({ durationMinutes })} /></Field>
          <Field label={t("clinic.service.days")} hint={form.days > 1 ? t("clinic.service.daysHint") : undefined}><input type="number" inputMode="numeric" min={1} max={30} value={form.days} className={`tabular ${inputClass}`} onChange={(e) => { const days = Math.max(1, Math.min(30, Math.trunc(Number(e.target.value) || 1))); set({ days, ...(days > 1 && { onlineBookable: false }) }); }} /></Field>
          <Field label={t("common.price")} required><MoneyInput value={form.price} label={t("common.price")} onChange={(price) => set({ price })} /></Field>
          <Field label={t("clinic.service.deposit")}>
            <div className="flex gap-2">
              <select value={form.depositMode} aria-label={t("clinic.service.deposit")} onChange={(e) => set({ depositMode: e.target.value as ServiceInput["depositMode"], depositValue: 0 })} className={inputBase}>
                {(["none", "percent", "fixed"] as const).map((m) => <option key={m} value={m}>{t(`clinic.service.depositMode.${m}`)}</option>)}
              </select>
              {form.depositMode === "percent" && <PercentInput bps={form.depositValue} label={t("clinic.service.depositMode.percent")} onChange={(depositValue) => set({ depositValue })} />}
              {form.depositMode === "fixed" && <MoneyInput value={form.depositValue || null} label={t("clinic.service.depositMode.fixed")} onChange={(v) => set({ depositValue: v ?? 0 })} />}
            </div>
          </Field>
          <div className="sm:col-span-2"><Field label={t("clinic.service.description")}><textarea rows={2} maxLength={2000} value={form.clientDescription ?? ""} onChange={(e) => set({ clientDescription: e.target.value })} className={inputClass} /></Field></div>
          <ColorField label={t("clinic.service.color")} value={form.color} onChange={(color) => set({ color })} />
          <div>
            <Check checked={form.onlineBookable} disabled={form.days > 1} onChange={(onlineBookable) => set({ onlineBookable })}>{t("clinic.service.onlineBookable")}</Check>
            <Check checked={form.video} onChange={(video) => set({ video })}>{t("clinic.service.video")}</Check>
            <Check checked={form.taxable} onChange={(taxable) => set({ taxable })}>{t("clinic.service.taxable")}</Check>
          </div>
        </div>
      </Panel>
      <Panel title={t("clinic.service.processing")}>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-2">
          <p className="text-sm text-muted sm:col-span-2">{t("clinic.service.processingHint")}</p>
          <Field label={t("clinic.service.setup")}><MinutesInput value={form.setupMinutes} max={form.durationMinutes} label={t("clinic.service.setup")} onChange={(setupMinutes) => set({ setupMinutes })} /></Field>
          <Field label={t("clinic.service.processingMinutes")}><MinutesInput value={form.processingMinutes} max={Math.max(0, form.durationMinutes - form.setupMinutes)} label={t("clinic.service.processingMinutes")} onChange={(processingMinutes) => set({ processingMinutes })} /></Field>
          {form.processingMinutes > 0 && <p className="tabular text-sm sm:col-span-2">{t("clinic.service.processingShown", { from: form.setupMinutes, to: form.setupMinutes + form.processingMinutes, total: form.durationMinutes })}</p>}
        </div>
      </Panel>
      {data.clinics.length > 1 && people(t("clinic.branch.offered"), t("clinic.branch.offeredHint"), data.clinics, "branchIds")}
      {people(t("clinic.service.people"), t("clinic.service.peopleHint"), data.people, "employeeIds")}
      <Panel title={t("clinic.service.terms")}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          <p className="text-sm text-muted">{t("clinic.service.termsHint")}</p>
          {form.terms.map((x) => (
            <div key={x.userId} className="rounded border border-line p-3">
              <div className="mb-2 flex items-center justify-between gap-2"><span className="font-medium">{nameOf(x.userId)}</span><button type="button" className={`${iconButton} -my-2 -mr-2`} aria-label={t("clinic.checkout.remove", { name: nameOf(x.userId) })} onClick={() => set({ terms: form.terms.filter((y) => y !== x) })}><Icon name="trash" size={18} /></button></div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Field label={t("common.price")}><MoneyInput value={x.price} label={`${t("common.price")}: ${nameOf(x.userId)}`} onChange={(price) => term(x.userId, { price })} /></Field>
                <Field label={t("clinic.service.minutes")}><input type="number" inputMode="numeric" min={5} max={720} step={5} value={x.durationMinutes ?? ""} placeholder={String(form.durationMinutes)} aria-label={`${t("clinic.service.minutes")}: ${nameOf(x.userId)}`} onChange={(e) => term(x.userId, { durationMinutes: e.target.value === "" ? null : Math.max(0, Math.min(720, Math.trunc(Number(e.target.value) || 0))) })} className={`tabular ${inputClass}`} /></Field>
                <Field label={t("clinic.service.backbar")}><MoneyInput value={x.backbar} label={`${t("clinic.service.backbar")}: ${nameOf(x.userId)}`} onChange={(backbar) => term(x.userId, { backbar })} /></Field>
              </div>
            </div>
          ))}
          <AddFrom label={t("clinic.service.addTerms")} options={data.people.filter((p) => !form.terms.some((x) => x.userId === p.id))} onPick={(p) => set({ terms: [...form.terms, { userId: p.id, price: null, durationMinutes: null, backbar: null }] })} />
        </div>
      </Panel>
      {people(t("clinic.service.rooms"), t("clinic.service.roomsHint"), data.rooms, "resourceIds")}
      <Panel title={t("clinic.service.prepaid")}>
        <div className="flex flex-col gap-2 px-5 pb-4">
          <p className="text-sm text-muted">{t("clinic.service.prepaidHint")}</p>
          {form.prepaidOffers.map((o, i) => {
            const change = (next: Partial<typeof o>) => set({ prepaidOffers: form.prepaidOffers.map((x, j) => (j === i ? { ...x, ...next } : x)) });
            const listed = o.qty * (form.price ?? 0);
            return (
              <div key={i} className="grid grid-cols-[6rem_1fr_auto] items-center gap-2">
                <input type="number" min={1} max={1000} inputMode="numeric" value={o.qty} aria-label={t("clinic.service.prepaidQty")} onChange={(e) => change({ qty: Math.max(1, Math.min(1000, Math.trunc(Number(e.target.value) || 1))) })} className={`tabular ${inputBase}`} />
                <MoneyInput value={o.price} label={t("clinic.service.prepaidPrice")} onChange={(price) => change({ price })} />
                <button type="button" className={iconButton} aria-label={t("clinic.service.prepaidRemove")} onClick={() => set({ prepaidOffers: form.prepaidOffers.filter((_, j) => j !== i) })}><Icon name="trash" size={18} /></button>
                {o.price != null && listed > o.price && <p className="tabular col-span-3 -mt-1 text-xs text-muted">{t("clinic.service.prepaidSaves", { amount: formatMoney(listed - o.price) })}</p>}
              </div>
            );
          })}
          {form.prepaidOffers.length < 10 && <button type="button" className={`${plain} -ml-3 self-start`} onClick={() => set({ prepaidOffers: [...form.prepaidOffers, { qty: 5, price: (form.price ?? 0) * 5 }] })}><Icon name="plus" size={18} /> {t("clinic.service.prepaidAdd")}</button>}
        </div>
      </Panel>
      <Panel title={t("clinic.service.cost")}>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-2">
          <Field label={t("clinic.service.backbar")} hint={t("clinic.service.backbarHint")}><MoneyInput value={form.backbar || null} label={t("clinic.service.backbar")} onChange={(v) => set({ backbar: v ?? 0 })} /></Field>
          <Field label={t("clinic.service.backbarWhen")}>
            <select value={form.backbarAfter ? "after" : "before"} onChange={(e) => set({ backbarAfter: e.target.value === "after" })} className={inputClass}>
              <option value="before">{t("clinic.service.backbarBefore")}</option><option value="after">{t("clinic.service.backbarAfter")}</option>
            </select>
          </Field>
          <Field label={t("clinic.service.bonus")} hint={t("clinic.service.bonusHint")}><MoneyInput value={form.bonus || null} label={t("clinic.service.bonus")} onChange={(v) => set({ bonus: v ?? 0 })} /></Field>
          <Field label={t("clinic.service.commission")} hint={t("clinic.service.commissionHint")}>
            <div className="flex gap-2">
              <select value={!form.commission ? "own" : form.commission.percent ? "percent" : "fixed"} aria-label={t("clinic.service.commission")} className={inputBase} onChange={(e) => set({ commission: e.target.value === "own" ? null : { percent: e.target.value === "percent", value: 0 } })}>
                <option value="own">{t("clinic.service.commissionOwn")}</option><option value="percent">{t("clinic.service.depositMode.percent")}</option><option value="fixed">{t("clinic.service.depositMode.fixed")}</option>
              </select>
              {form.commission?.percent && <PercentInput bps={form.commission.value} label={t("clinic.service.commission")} onChange={(value) => set({ commission: { percent: true, value } })} />}
              {form.commission && !form.commission.percent && <MoneyInput value={form.commission.value || null} label={t("clinic.service.commission")} onChange={(v) => set({ commission: { percent: false, value: v ?? 0 } })} />}
            </div>
          </Field>
          {data.taxes.length > 0 && (
            <fieldset className="sm:col-span-2">
              <legend className="mb-1 text-xs text-muted">{t("clinic.service.taxes")}</legend>
              <div className="grid grid-cols-1 sm:grid-cols-2">{data.taxes.map((x) => <Check key={x.id} checked={form.taxIds.includes(x.id)} onChange={(on) => set({ taxIds: toggle(form.taxIds, x.id, on) })}>{x.name} ({formatRateBps(x.rateBps)})</Check>)}</div>
            </fieldset>
          )}
        </div>
      </Panel>
      <Panel title={t("clinic.service.supplies")}>
        <div className="px-5 pb-5">
          <p className="mb-2 text-sm text-muted">{t("clinic.service.suppliesHint")}</p>
          <SupplySearch onPick={(item) => setRecipe((all) => (all.some((r) => r.itemId === item.id) ? all : [...all, { itemId: item.id, name: item.name, unit: item.unit, qty: 1 }]))} />
          <CountedList
            rows={recipe.map((r) => ({ id: r.itemId, name: r.name, qty: r.qty, note: r.unit }))}
            onQty={(id, qty) => setRecipe(recipe.map((r) => (r.itemId === id ? { ...r, qty } : r)))} onRemove={(id) => setRecipe(recipe.filter((r) => r.itemId !== id))}
          />
        </div>
      </Panel>
      <Refusal failure={failure} />
      <SaveBar>
        {s && <button type="button" className={s.archivedAt ? outline : danger} disabled={busy} onClick={() => start(async () => { const r = await archiveAction("service", s.id, !s.archivedAt); if (r.ok) router.push("/clinic/services"); else setFailure(r); })}>{t(s.archivedAt ? "clinic.client.restore" : "clinic.catalogue.archive")}</button>}
        <button type="button" className={primary} disabled={busy} onClick={save}>{t("common.save")}</button>
      </SaveBar>
    </>
  );
}

/** Finds pharmacy items; the shelf they come off is the pharmacy's own. */
function SupplySearch({ onPick }: { onPick: (item: { id: string; name: string; unit: string }) => void }) {
  const t = useTranslations();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Array<{ id: string; name: string; brand: string | null; unit: string; code: string }>>([]);
  const latest = useRef(0);
  useEffect(() => {
    const run = ++latest.current;
    const text = query.trim();
    const timer = setTimeout(async () => {
      const result = text.length >= 2 ? await searchSuppliesAction(text) : null;
      if (run === latest.current) setFound(result?.ok ? result.data : []);
    }, 200);
    return () => clearTimeout(timer);
  }, [query]);
  return (
    <>
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("clinic.service.searchSupplies")} aria-label={t("clinic.service.searchSupplies")} className={inputClass} />
      {found.length > 0 && (
        <ul className="mt-1 max-h-64 divide-y divide-rule overflow-y-auto rounded border border-line">
          {found.map((item) => (
            <li key={item.id}><button type="button" onClick={() => { onPick(item); setQuery(""); }} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 text-left text-sm hover:bg-accent-soft"><span className="truncate">{item.name}{item.brand ? <span className="text-muted"> · {item.brand}</span> : null}</span><span className="text-faint">{item.code}</span></button></li>
          ))}
        </ul>
      )}
    </>
  );
}
