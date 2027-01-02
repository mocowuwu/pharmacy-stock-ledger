"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatRateBps } from "@/lib/format/money";
import { saveDiscountLevelAction, switchDiscountLevelAction } from "../../actions";
import type { Failure } from "../../result";
import { PercentInput } from "../../checkout/_parts/Discounts";
import { Switch } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Records } from "../../../_ui/lists";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { iconButton, plain, primary } from "../../../_ui/styles";

type Draft = { id: string | null; name: string; serviceDiscountBps: number; productDiscountBps: number };
type Level = Draft & { id: string; off: boolean; clients: number };

export function DiscountLevels({ levels }: { levels: Level[] }) {
  const t = useTranslations();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const close = () => { setEditing(null); setFailure(null); };
  const rate = (bps: number) => <span className="tabular">{formatRateBps(bps)}</span>;
  return (
    <Panel title={t("clinic.settings.discounts")} actions={<button type="button" className={plain} onClick={() => setEditing({ id: null, name: "", serviceDiscountBps: 0, productDiscountBps: 0 })}><Icon name="plus" size={18} /> {t("clinic.settings.newDiscount")}</button>}>
      <p className="px-5 pb-2 text-sm">{t("clinic.settings.discountsHint")}</p>
      <Refusal failure={editing ? null : failure} />
      <Records
        columns={[{ label: t("clinic.settings.discountName") }, { label: t("clinic.client.offServices"), end: true }, { label: t("clinic.client.offProducts"), end: true }, { label: t("clinic.nav.clients") }, { label: t("common.status") }, { label: "", end: true }]}
        rows={levels.map((x) => ({
          key: x.id, faint: x.off,
          cells: [
            x.name, <span key="s">{rate(x.serviceDiscountBps)}</span>, <span key="p">{rate(x.productDiscountBps)}</span>, t("clinic.settings.discountClients", { n: x.clients }),
            <Switch key="o" on={!x.off} disabled={busy} onChange={(on) => start(async () => { const r = await switchDiscountLevelAction(x.id, !on); setFailure(r.ok ? null : r); })}>{t(x.off ? "clinic.promotion.stopped" : "clinic.catalogue.active")}</Switch>,
            <button key="e" type="button" className={iconButton} aria-label={t("clinic.settings.editNamed", { name: x.name })} onClick={() => setEditing({ id: x.id, name: x.name, serviceDiscountBps: x.serviceDiscountBps, productDiscountBps: x.productDiscountBps })}><Icon name="edit" size={18} /></button>,
          ],
        }))}
        empty={t("clinic.settings.noDiscounts")}
      />
      {editing && (
        <Dialog
          title={t(editing.id ? "clinic.settings.editDiscount" : "clinic.settings.newDiscount")} onClose={close}
          footer={<button type="button" className={primary} disabled={busy || !editing.name.trim()} onClick={() => start(async () => { const r = await saveDiscountLevelAction(editing); if (r.ok) close(); else setFailure(r); })}>{t("common.save")}</button>}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label={t("clinic.settings.discountName")} required><input value={editing.name} maxLength={60} placeholder="VVIP" onChange={(e) => setEditing({ ...editing, name: e.target.value })} className={inputClass} /></Field></div>
            <Field label={t("clinic.client.offServices")}><PercentInput bps={editing.serviceDiscountBps} label={t("clinic.client.offServices")} onChange={(serviceDiscountBps) => setEditing({ ...editing, serviceDiscountBps })} /></Field>
            <Field label={t("clinic.client.offProducts")}><PercentInput bps={editing.productDiscountBps} label={t("clinic.client.offProducts")} onChange={(productDiscountBps) => setEditing({ ...editing, productDiscountBps })} /></Field>
          </div>
          <Refusal failure={failure} />
        </Dialog>
      )}
    </Panel>
  );
}
