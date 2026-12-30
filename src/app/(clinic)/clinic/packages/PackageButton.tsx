"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/components/ui";
import { formatMoney } from "@/lib/format/money";
import { savePackageAction } from "../actions";
import type { Failure } from "../result";
import { Check, MoneyInput } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Dialog, iconButton, pill, plain, Refusal } from "../../_ui/parts";

type Service = { id: string; name: string; price: number };
type Initial = { id: string; name: string; price: number; taxable: boolean; items: Array<{ serviceId: string; qty: number }> };

export function PackageButton({ services, initial }: { services: Service[]; initial: Initial | null }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={initial ? plain : pill} onClick={() => setOpen(true)}>{t(initial ? "common.edit" : "clinic.package.new")}</button>
      {open && <PackageDialog services={services} initial={initial} onClose={() => setOpen(false)} />}
    </>
  );
}

function PackageDialog({ services, initial, onClose }: { services: Service[]; initial: Initial | null; onClose: () => void }) {
  const t = useTranslations();
  const [name, setName] = useState(initial?.name ?? "");
  const [price, setPrice] = useState<number | null>(initial?.price ?? null);
  const [taxable, setTaxable] = useState(initial?.taxable ?? true);
  const [items, setItems] = useState(initial?.items ?? [{ serviceId: services[0]?.id ?? "", qty: 1 }]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const worth = items.reduce((sum, i) => sum + i.qty * (services.find((s) => s.id === i.serviceId)?.price ?? 0), 0);
  const change = (index: number, next: Partial<(typeof items)[number]>) => setItems(items.map((i, x) => (x === index ? { ...i, ...next } : i)));
  return (
    <Dialog
      title={t(initial ? "clinic.package.edit" : "clinic.package.new")} onClose={onClose}
      footer={<button type="button" className={pill} disabled={busy || !name.trim() || price == null} onClick={() => start(async () => { const r = await savePackageAction({ id: initial?.id ?? null, name, price: price ?? 0, taxable, items: items.filter((i) => i.serviceId) }); if (r.ok) onClose(); else setFailure(r); })}>{t("common.save")}</button>}
    >
      <div className="flex flex-col gap-4">
        <Field label={t("clinic.package.name")} required><input value={name} maxLength={160} onChange={(e) => setName(e.target.value)} className={inputClass} /></Field>
        <div>
          <p className="mb-1.5 text-sm font-medium">{t("clinic.package.contents")}</p>
          <ul className="flex flex-col gap-2">
            {items.map((item, index) => (
              <li key={index} className="flex items-center gap-2">
                <input type="number" min={1} max={999} inputMode="numeric" value={item.qty} aria-label={t("common.quantity")} onChange={(e) => change(index, { qty: Math.max(1, Math.min(999, Math.trunc(Number(e.target.value) || 1))) })} className={`tabular w-20 ${inputBase}`} />
                <select value={item.serviceId} aria-label={t("clinic.book.pickService")} onChange={(e) => change(index, { serviceId: e.target.value })} className={inputClass}>
                  {!services.some((s) => s.id === item.serviceId) && <option value={item.serviceId}>–</option>}
                  {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button type="button" className={iconButton} aria-label={t("clinic.book.removeService")} onClick={() => setItems(items.filter((_, x) => x !== index))}><Icon name="trash" size={18} /></button>
              </li>
            ))}
          </ul>
          <button type="button" className={`${plain} mt-1`} onClick={() => setItems([...items, { serviceId: services[0]?.id ?? "", qty: 1 }])}><Icon name="plus" size={18} /> {t("clinic.book.addService")}</button>
        </div>
        <Field label={t("common.price")} required hint={worth > 0 ? t("clinic.package.worth", { amount: formatMoney(worth) }) : undefined}><MoneyInput value={price} label={t("common.price")} onChange={setPrice} /></Field>
        <Check checked={taxable} onChange={setTaxable}>{t("clinic.service.taxable")}</Check>
        {initial && <p className="text-sm text-muted">{t("clinic.package.editHint")}</p>}
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
