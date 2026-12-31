"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../result";
import { addCategoryAction } from "../../../stock-actions";
import { Field, inputClass } from "../../../../_ui/form";
import { Icon } from "../../../../_ui/icons";
import { Dialog, Refusal } from "../../../../_ui/parts";
import { create, primary } from "../../../../_ui/styles";

export function AddCategory() {
  const t = useTranslations();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () => start(async () => {
    const r = await addCategoryAction({ name });
    setFailure(r.ok ? null : r);
    if (r.ok) { setName(""); setAt(null); }
  });
  return (
    <>
      <button type="button" className={create} onClick={(e) => setAt({ x: e.clientX, y: e.clientY })}><Icon name="plus" size={18} /> {t("categories.add")}</button>
      {at && (
        <Dialog title={t("categories.add")} at={at} onClose={() => setAt(null)} footer={<button type="button" className={primary} disabled={busy || !name.trim()} onClick={save}>{t("common.save")}</button>}>
          <div className="flex flex-col gap-3">
            <Field label={t("categories.name")} required><input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) save(); }} maxLength={100} className={inputClass} /></Field>
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
