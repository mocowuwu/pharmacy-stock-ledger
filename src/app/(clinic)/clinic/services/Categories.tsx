"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import { saveCategoryAction } from "../actions";
import type { Failure } from "../result";
import { ArchiveButton } from "../../_ui/ArchiveButton";
import { Dialog, Refusal } from "../../_ui/parts";
import { outline, plain } from "../../_ui/styles";

type Category = { id: string; name: string; color: string };

/** A category gives its services their colour on the appointment book. */
export function Categories({ categories }: { categories: Category[] }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={outline} onClick={() => setOpen(true)}>{t("clinic.category.title")}</button>
      {open && (
        <Dialog title={t("clinic.category.title")} onClose={() => setOpen(false)}>
          <p className="mb-3 text-sm text-muted">{t("clinic.category.hint")}</p>
          <CategoryRows categories={categories} />
        </Dialog>
      )}
    </>
  );
}

/** Every category, ready to be renamed or recoloured, and an empty line for a new one. */
export function CategoryRows({ categories }: { categories: Category[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {categories.map((c) => <CategoryRow key={`${c.id}-${c.name}-${c.color}`} category={c} />)}
      <CategoryRow key={`new-${categories.length}`} category={null} />
    </ul>
  );
}

function CategoryRow({ category }: { category: Category | null }) {
  const t = useTranslations();
  const [name, setName] = useState(category?.name ?? "");
  const [color, setColor] = useState(category?.color ?? "#3a8fb7");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const changed = name.trim() !== (category?.name ?? "") || (category != null && color !== category.color);
  return (
    <li>
      <div className="flex items-center gap-2">
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label={t("clinic.category.color")} className="h-11 w-11 shrink-0 cursor-pointer rounded border border-line bg-surface p-1" />
        <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={t("clinic.category.new")} aria-label={t("clinic.category.name")} className={inputClass} />
        {changed ? (
          <button type="button" className={outline} disabled={busy || !name.trim()} onClick={() => start(async () => { const r = await saveCategoryAction({ id: category?.id ?? null, name, color }); setFailure(r.ok ? null : r); })}>{t(category ? "common.save" : "clinic.checkout.add")}</button>
        ) : category ? <ArchiveButton kind="category" id={category.id} archived={false} /> : <span className={`${plain} invisible`}>{t("common.save")}</span>}
      </div>
      <Refusal failure={failure} />
    </li>
  );
}
