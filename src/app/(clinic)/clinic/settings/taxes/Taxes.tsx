"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatRateBps } from "@/lib/format/money";
import { saveTaxAction, switchTaxAction } from "../../actions";
import type { Failure } from "../../result";
import { PercentInput } from "../../checkout/_parts/Discounts";
import { Switch } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Records } from "../../../_ui/lists";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { iconButton, plain, primary } from "../../../_ui/styles";

type Tax = { id: string; name: string; rateBps: number; off: boolean; services: number };

export function Taxes({ taxes }: { taxes: Tax[] }) {
  const t = useTranslations();
  const [editing, setEditing] = useState<{ id: string | null; name: string; rateBps: number } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <Panel title={t("clinic.settings.taxes")} actions={<button type="button" className={plain} onClick={() => setEditing({ id: null, name: "", rateBps: 0 })}><Icon name="plus" size={18} /> {t("clinic.settings.newTax")}</button>}>
      <p className="px-5 pb-2 text-sm">{t("clinic.settings.taxesHint")}</p>
      <Records
        columns={[{ label: t("clinic.settings.taxName") }, { label: t("clinic.settings.taxRate"), end: true }, { label: t("clinic.nav.services") }, { label: t("common.status") }, { label: "", end: true }]}
        rows={taxes.map((x) => ({
          key: x.id, faint: x.off,
          cells: [
            x.name, <span key="r" className="tabular">{formatRateBps(x.rateBps)}</span>, t("clinic.settings.taxServices", { n: x.services }),
            <Switch key="s" on={!x.off} disabled={busy} onChange={(on) => start(async () => void (await switchTaxAction(x.id, on)))}>{t(x.off ? "clinic.promotion.stopped" : "clinic.catalogue.active")}</Switch>,
            <button key="e" type="button" className={iconButton} aria-label={t("clinic.settings.editNamed", { name: x.name })} onClick={() => setEditing({ id: x.id, name: x.name, rateBps: x.rateBps })}><Icon name="edit" size={18} /></button>,
          ],
        }))}
        empty={t("clinic.settings.noTaxes")}
      />
      {editing && (
        <Dialog
          title={t(editing.id ? "clinic.settings.editTax" : "clinic.settings.newTax")} onClose={() => { setEditing(null); setFailure(null); }}
          footer={<button type="button" className={primary} disabled={busy || !editing.name.trim() || editing.rateBps <= 0} onClick={() => start(async () => { const r = await saveTaxAction(editing); if (r.ok) { setEditing(null); setFailure(null); } else setFailure(r); })}>{t("common.save")}</button>}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_8rem]">
            <Field label={t("clinic.settings.taxName")} required><input value={editing.name} maxLength={60} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className={inputClass} /></Field>
            <Field label={t("clinic.settings.taxRate")} required><PercentInput bps={editing.rateBps} label={t("clinic.settings.taxRate")} onChange={(rateBps) => setEditing({ ...editing, rateBps })} /></Field>
          </div>
          <Refusal failure={failure} />
        </Dialog>
      )}
    </Panel>
  );
}
