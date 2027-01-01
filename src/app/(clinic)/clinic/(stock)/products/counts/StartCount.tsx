"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../result";
import { startCountAction } from "../../../stock-actions";
import { Alert, Field, inputClass } from "../../../../_ui/form";
import { Icon } from "../../../../_ui/icons";
import { Dialog, Refusal } from "../../../../_ui/parts";
import { create, neutral, primary } from "../../../../_ui/styles";

/** A name and what to count; the sheet itself opens as a page of its own. */
export function StartCount({ categories }: { categories: Array<{ id: string; name: string; batches: number }> }) {
  const t = useTranslations();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", categoryId: "", notes: "" });
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () => start(async () => {
    const r = await startCountAction({ name: form.name.trim(), categoryId: form.categoryId || null, notes: form.notes.trim() || null });
    if (r.ok) router.push(`/clinic/products/counts/${r.data}`);
    else setFailure(r);
  });
  return (
    <>
      <button type="button" className={create} onClick={() => setOpen(true)}><Icon name="plus" size={18} /> {t("counts.start")}</button>
      {open && (
        <Dialog
          title={t("counts.newTitle")} onClose={() => setOpen(false)}
          footer={<><button type="button" className={neutral} onClick={() => setOpen(false)}>{t("common.cancel")}</button><button type="button" className={primary} disabled={busy || !form.name.trim()} onClick={save}>{t("counts.create")}</button></>}
        >
          <div className="flex flex-col gap-4">
            <Field label={t("counts.name")} required><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={120} placeholder={t("counts.namePlaceholder")} className={inputClass} /></Field>
            <Field label={t("counts.scope")} hint={t("counts.categoryHint")}>
              <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className={inputClass}>
                <option value="">{t("counts.wholePharmacy")}</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name} · {t("counts.batchCount", { count: c.batches })}</option>)}
              </select>
            </Field>
            <Field label={t("common.notes")}><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={500} className={inputClass} /></Field>
            <Alert tone="warning">{t("counts.freezeWarning")}</Alert>
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
