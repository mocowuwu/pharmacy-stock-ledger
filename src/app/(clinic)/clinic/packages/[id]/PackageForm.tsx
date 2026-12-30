"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { PackageInput } from "@/lib/clinic/catalogue";
import { PACKAGE_PRICE_MODES, type PackagePriceMode } from "@/lib/clinic/enums";
import { applyRateBps, formatMoney } from "@/lib/format/money";
import { archiveAction, savePackageAction, searchProductsAction } from "../../actions";
import { PercentInput } from "../../checkout/_parts/Discounts";
import type { Failure } from "../../result";
import { Combo } from "../../../_ui/Combo";
import { Check, CountInput, MoneyInput, Switch } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Records } from "../../../_ui/lists";
import { Panel, Refusal, SaveBar } from "../../../_ui/parts";
import { danger, iconButton, outline, primary } from "../../../_ui/styles";

type Service = { id: string; name: string; price: number };
type Good = { id: string; name: string; price: number; qty: number };
type Initial = Omit<PackageInput, "products"> & { id: string; products: Good[] };

export function PackageForm({ services, categories, initial, archived }: { services: Service[]; categories: string[]; initial: Initial | null; archived: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [category, setCategory] = useState(initial?.category ?? "");
  const [mode, setMode] = useState<PackagePriceMode>(initial?.priceMode ?? "fixed");
  const [price, setPrice] = useState<number | null>(initial?.priceMode === "fixed" ? initial.price : null);
  const [bps, setBps] = useState(initial?.discountBps ?? 0);
  const [taxable, setTaxable] = useState(initial?.taxable ?? true);
  const [autoRedeem, setAutoRedeem] = useState(initial?.autoRedeem ?? false);
  const [items, setItems] = useState(initial?.items ?? []);
  const [goods, setGoods] = useState<Good[]>(initial?.products ?? []);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const serviceOf = (id: string) => services.find((s) => s.id === id);
  const worth = items.reduce((sum, i) => sum + i.qty * (serviceOf(i.serviceId)?.price ?? 0), 0) + goods.reduce((sum, g) => sum + g.qty * g.price, 0);
  const asked = mode === "fixed" ? price : mode === "full" ? worth : worth - applyRateBps(worth, bps);
  const run = (work: () => Promise<{ ok: true } | Failure>) => start(async () => { const r = await work(); if (r.ok) router.push("/clinic/packages"); else setFailure(r); });
  const save = () => run(() => savePackageAction({
    id: initial?.id ?? null, name, category, priceMode: mode, price: mode === "fixed" ? (price ?? 0) : 0, discountBps: mode === "percent" ? bps : 0,
    taxable, autoRedeem, items, products: goods.map(({ id, qty }) => ({ itemId: id, qty })),
  }));
  const row = (id: string, called: string, each: number, qty: number, onQty: (qty: number) => void, onRemove: () => void, kind: string) => ({
    key: id,
    cells: [
      called, kind, <span key="p" className="tabular">{formatMoney(each)}</span>, <CountInput key="q" value={qty} min={1} className="w-20" label={`${t("common.quantity")}: ${called}`} onChange={onQty} />,
      <button key="x" type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name: called })} onClick={onRemove}><Icon name="trash" size={18} /></button>,
    ],
  });
  const offered = services.filter((s) => !items.some((i) => i.serviceId === s.id));
  return (
    <>
      <Panel title={t("clinic.package.info")}>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-3">
          <Field label={t("common.name")} required><input value={name} maxLength={160} onChange={(e) => setName(e.target.value)} className={inputClass} /></Field>
          <Field label={t("common.price")} required>
            {mode === "fixed" ? <MoneyInput value={price} label={t("common.price")} onChange={setPrice} /> : <span className="tabular flex min-h-9 items-center text-sm font-medium">{formatMoney(asked ?? 0)}</span>}
          </Field>
          <Field label={t("clinic.service.category")}><input value={category ?? ""} list="package-categories" maxLength={80} placeholder={t("clinic.package.pickCategory")} onChange={(e) => setCategory(e.target.value)} className={inputClass} /></Field>
          <datalist id="package-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          <Field label={t("clinic.package.priceMode")} hint={worth > 0 ? t("clinic.package.worth", { amount: formatMoney(worth) }) : undefined}>
            <select value={mode} onChange={(e) => setMode(e.target.value as PackagePriceMode)} className={inputClass}>
              {PACKAGE_PRICE_MODES.map((m) => <option key={m} value={m}>{t(`clinic.package.mode.${m}`)}</option>)}
            </select>
          </Field>
          {mode === "percent" && <Field label={t("clinic.checkout.discount")}><PercentInput bps={bps} label={t("clinic.checkout.discount")} onChange={setBps} /></Field>}
          <div className="sm:col-span-3"><Check checked={taxable} onChange={setTaxable}>{t("clinic.service.taxable")}</Check></div>
        </div>
      </Panel>
      <Panel title={t("clinic.package.both")} actions={<Switch on={autoRedeem} onChange={setAutoRedeem}>{t("clinic.package.autoRedeem")}</Switch>}>
        <div className="max-w-sm px-5 pt-1 pb-1">
          <Combo
            grey label={t("clinic.package.searchBoth")} placeholder={t("clinic.package.searchBoth")}
            options={offered.map((s) => ({ id: s.id, name: s.name, group: t("clinic.nav.services"), end: formatMoney(s.price) }))}
            find={async (text) => {
              const r = await searchProductsAction(text);
              return r.ok ? r.data.filter((p) => !goods.some((g) => g.id === p.id)).map((p) => ({ id: `p:${p.id}:${p.price}`, name: p.name, group: t("clinic.promotion.products"), end: formatMoney(p.price) })) : [];
            }}
            onPick={(o) => {
              const [kind, id, each] = o.id.split(":");
              if (kind === "p") setGoods([...goods, { id, name: o.name, price: Number(each), qty: 1 }]);
              else setItems([...items, { serviceId: o.id, qty: 1 }]);
            }}
          />
        </div>
        <Records
          columns={[{ label: t("common.name") }, { label: t("clinic.giftCard.type") }, { label: t("common.price"), end: true }, { label: t("common.quantity") }, { label: "", end: true }]}
          rows={[
            ...items.map((i) => row(i.serviceId, serviceOf(i.serviceId)?.name ?? "–", serviceOf(i.serviceId)?.price ?? 0, i.qty, (qty) => setItems(items.map((x) => (x === i ? { ...x, qty } : x))), () => setItems(items.filter((x) => x !== i)), t("clinic.line.service"))),
            ...goods.map((g) => row(g.id, g.name, g.price, g.qty, (qty) => setGoods(goods.map((x) => (x === g ? { ...x, qty } : x))), () => setGoods(goods.filter((x) => x !== g)), t("clinic.line.product"))),
          ]}
          empty={t("clinic.package.empty")}
        />
      </Panel>
      {initial && <p className="text-sm text-muted">{t("clinic.package.editHint")}</p>}
      <Refusal failure={failure} />
      <SaveBar>
        {initial && <button type="button" className={archived ? outline : danger} disabled={busy} onClick={() => run(() => archiveAction("package", initial.id, !archived))}>{t(archived ? "clinic.client.restore" : "clinic.catalogue.archive")}</button>}
        <button type="button" className={primary} disabled={busy || !name.trim() || items.length + goods.length === 0 || (mode === "fixed" && price == null)} onClick={save}>{t("common.save")}</button>
      </SaveBar>
    </>
  );
}
