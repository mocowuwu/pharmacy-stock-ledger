"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/components/ui";
import { RESOURCE_KINDS } from "@/lib/clinic/enums";
import { saveResourceAction } from "../actions";
import type { Failure } from "../result";
import { Dialog, pill, plain, Refusal } from "../../_ui/parts";

type Kind = (typeof RESOURCE_KINDS)[number];

export function RoomButton({ initial }: { initial: { id: string; name: string; kind: Kind } | null }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<Kind>(initial?.kind ?? "room");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () =>
    start(async () => {
      const result = await saveResourceAction({ id: initial?.id ?? null, name, kind });
      if (!result.ok) return setFailure(result);
      setOpen(false);
      setFailure(null);
      if (!initial) setName("");
    });
  return (
    <>
      <button type="button" className={initial ? plain : pill} onClick={() => setOpen(true)}>{t(initial ? "common.edit" : "clinic.room.new")}</button>
      {open && (
        <Dialog title={t(initial ? "clinic.room.edit" : "clinic.room.new")} onClose={() => setOpen(false)} footer={<button type="button" className={pill} disabled={busy || !name.trim()} onClick={save}>{t("common.save")}</button>}>
          <div className="flex flex-col gap-4">
            <Field label={t("clinic.room.name")} required><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={inputClass} /></Field>
            <Field label={t("clinic.room.kindLabel")}><select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={inputClass}>{RESOURCE_KINDS.map((k) => <option key={k} value={k}>{t(`clinic.room.kind.${k}`)}</option>)}</select></Field>
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
