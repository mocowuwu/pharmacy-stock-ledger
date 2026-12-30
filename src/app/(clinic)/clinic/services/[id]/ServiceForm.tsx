"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/components/ui";
import type { ServiceInput } from "@/lib/clinic/catalogue";
import type { readServiceForm } from "@/lib/dal/clinic/catalogue";
import { saveServiceAction, searchSuppliesAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, MinutesInput, MoneyInput } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { iconButton, Panel, pill, plain, Refusal } from "../../../_ui/parts";

type Data = Awaited<ReturnType<typeof readServiceForm>>;
type Supply = { itemId: string; name: string; unit: string; qty: number };

export function ServiceForm({ data }: { data: Data }) {
  const t = useTranslations();
  const router = useRouter();
  const s = data.service;
  const [form, setForm] = useState<Omit<ServiceInput, "consumables" | "price"> & { price: number | null }>({
    id: s?.id ?? null, code: s?.code ?? "", name: s?.name ?? "", clientDescription: s?.clientDescription ?? "",
    categoryId: s?.categoryId ?? data.categories[0]?.id ?? "", price: s?.price ?? null, durationMinutes: s?.durationMinutes ?? 60,
    taxable: s?.taxable ?? true, depositMode: s?.depositMode ?? "none", depositValue: s?.depositValue ?? 0, onlineBookable: s?.onlineBookable ?? false,
    employeeIds: data.employeeIds, resourceIds: data.resourceIds,
  });
  const [recipe, setRecipe] = useState<Supply[]>(data.recipe);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
  const save = () =>
    start(async () => {
      const result = await saveServiceAction({ ...form, price: form.price ?? 0, consumables: recipe.map(({ itemId, qty }) => ({ itemId, qty })) });
      if (result.ok) router.push("/clinic/services");
      else setFailure(result);
    });
  const people = (title: string, hint: string, rows: Array<{ id: string; name: string }>, key: "employeeIds" | "resourceIds") => (
    <Panel title={title}>
      <div className="px-4 py-3">
        <p className="mb-1 text-sm text-muted">{hint}</p>
        <div className="grid sm:grid-cols-2">{rows.map((r) => <Check key={r.id} checked={form[key].includes(r.id)} onChange={(on) => set({ [key]: toggle(form[key], r.id, on) })}>{r.name}</Check>)}</div>
        {rows.length === 0 && <p className="text-sm text-faint">{t("clinic.service.nothingToPick")}</p>}
      </div>
    </Panel>
  );
  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <div className="grid gap-4 p-4 sm:grid-cols-2">
          <Field label={t("clinic.service.name")} required><input value={form.name} maxLength={160} onChange={(e) => set({ name: e.target.value })} className={inputClass} /></Field>
          <Field label={t("clinic.service.code")} required hint={t("clinic.service.codeHint")}><input value={form.code} maxLength={20} onChange={(e) => set({ code: e.target.value })} className={`uppercase ${inputClass}`} /></Field>
          <Field label={t("clinic.service.category")} required>
            <select value={form.categoryId} onChange={(e) => set({ categoryId: e.target.value })} className={inputClass}>
              {data.categories.length === 0 && <option value="">{t("clinic.service.noCategory")}</option>}
              {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label={t("clinic.service.minutes")} required><MinutesInput value={form.durationMinutes} label={t("clinic.service.minutes")} onChange={(durationMinutes) => set({ durationMinutes })} /></Field>
          <Field label={t("common.price")} required><MoneyInput value={form.price} label={t("common.price")} onChange={(price) => set({ price })} /></Field>
          <Field label={t("clinic.service.deposit")}>
            <div className="flex gap-2">
              <select value={form.depositMode} aria-label={t("clinic.service.deposit")} onChange={(e) => set({ depositMode: e.target.value as ServiceInput["depositMode"], depositValue: 0 })} className={inputBase}>
                {(["none", "percent", "fixed"] as const).map((m) => <option key={m} value={m}>{t(`clinic.service.depositMode.${m}`)}</option>)}
              </select>
              {form.depositMode === "percent" && (
                <input type="number" min={0} max={100} inputMode="numeric" value={form.depositValue / 100} aria-label={t("clinic.service.depositMode.percent")} onChange={(e) => set({ depositValue: Math.round(Math.max(0, Math.min(100, Number(e.target.value) || 0)) * 100) })} className={`tabular min-w-0 flex-1 ${inputBase}`} />
              )}
              {form.depositMode === "fixed" && <MoneyInput value={form.depositValue || null} label={t("clinic.service.depositMode.fixed")} onChange={(v) => set({ depositValue: v ?? 0 })} />}
            </div>
          </Field>
          <div className="sm:col-span-2"><Field label={t("clinic.service.description")}><textarea rows={2} maxLength={2000} value={form.clientDescription ?? ""} onChange={(e) => set({ clientDescription: e.target.value })} className={inputClass} /></Field></div>
          <div className="sm:col-span-2">
            <Check checked={form.onlineBookable} onChange={(onlineBookable) => set({ onlineBookable })}>{t("clinic.service.onlineBookable")}</Check>
            <Check checked={form.taxable} onChange={(taxable) => set({ taxable })}>{t("clinic.service.taxable")}</Check>
          </div>
        </div>
      </Panel>
      {people(t("clinic.service.people"), t("clinic.service.peopleHint"), data.people, "employeeIds")}
      {people(t("clinic.service.rooms"), t("clinic.service.roomsHint"), data.rooms, "resourceIds")}
      <Panel title={t("clinic.service.supplies")}>
        <div className="p-4">
          <p className="mb-2 text-sm text-muted">{t("clinic.service.suppliesHint")}</p>
          <SupplySearch onPick={(item) => setRecipe((all) => (all.some((r) => r.itemId === item.id) ? all : [...all, { itemId: item.id, name: item.name, unit: item.unit, qty: 1 }]))} />
          <ul className="mt-2 divide-y divide-rule">
            {recipe.map((r) => (
              <li key={r.itemId} className="flex items-center gap-2 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <input
                  type="number" min={1} max={999} inputMode="numeric" value={r.qty} aria-label={`${t("common.quantity")}: ${r.name}`} className={`tabular w-20 ${inputBase}`}
                  onChange={(e) => setRecipe(recipe.map((x) => (x === r ? { ...r, qty: Math.max(1, Math.min(999, Math.trunc(Number(e.target.value) || 1))) } : x)))}
                />
                <span className="w-14 truncate text-muted">{r.unit}</span>
                <button type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name: r.name })} onClick={() => setRecipe(recipe.filter((x) => x !== r))}><Icon name="trash" size={18} /></button>
              </li>
            ))}
          </ul>
        </div>
      </Panel>
      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] rounded-lg border border-rule bg-surface p-3 shadow-[var(--shadow-card)] md:bottom-2">
        <Refusal failure={failure} />
        <div className={`flex justify-end gap-2 ${failure ? "mt-2" : ""}`}><Link href="/clinic/services" className={plain}>{t("common.cancel")}</Link><button type="button" className={pill} disabled={busy} onClick={save}>{t("common.save")}</button></div>
      </div>
    </div>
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
        <ul className="mt-1 max-h-64 divide-y divide-rule overflow-y-auto rounded-md border border-rule">
          {found.map((item) => (
            <li key={item.id}><button type="button" onClick={() => { onPick(item); setQuery(""); }} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 text-left text-sm hover:bg-accent-soft"><span className="truncate">{item.name}{item.brand ? <span className="text-muted"> · {item.brand}</span> : null}</span><span className="text-faint">{item.code}</span></button></li>
          ))}
        </ul>
      )}
    </>
  );
}
