"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { saveClientAction, searchClientsAction } from "../clinic/actions";
import type { Failure } from "../clinic/result";
import { Combo, Picked } from "./Combo";
import { Refusal } from "./parts";
import { neutral, outline, primary } from "./styles";

export type PickedClient = { id: string; name: string; phone: string | null };

/** Finds a client by name or phone, or adds one without leaving the booking. */
export function ClientPicker({ value, onChange, canAdd, label, grey, autoFocus = false }: {
  value: PickedClient | null;
  onChange: (client: PickedClient | null) => void;
  canAdd: boolean;
  label?: ReactNode;
  grey?: boolean;
  autoFocus?: boolean;
}) {
  const t = useTranslations();
  const [adding, setAdding] = useState(false);
  const canStart = canAdd && !value && !adding;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {(label || canStart) && (
        <div className="flex items-end justify-between gap-2">
          <span className="text-xs text-muted">{label}</span>
          {canStart && <button type="button" className="-my-2 min-h-11 text-sm text-accent hover:underline pointer-fine:my-0 pointer-fine:min-h-0" onClick={() => setAdding(true)}>+ {t("clinic.client.new")}</button>}
        </div>
      )}
      {value ? (
        <Picked label={t("clinic.client.change")} onClear={() => onChange(null)}>
          {value.name}{value.phone && <span className="tabular ml-2 text-muted">{value.phone}</span>}
        </Picked>
      ) : adding ? (
        <NewClient initial="" onCancel={() => setAdding(false)} onAdded={(client) => { setAdding(false); onChange(client); }} />
      ) : (
        <Combo
          label={t("clinic.client.search")} placeholder={t("clinic.client.type")} grey={grey} autoFocus={autoFocus}
          find={async (text) => {
            const result = await searchClientsAction(text);
            return result.ok ? result.data.map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}`.trim(), end: c.phone ?? c.clientNumber })) : [];
          }}
          onPick={(c) => onChange({ id: c.id, name: c.name, phone: typeof c.end === "string" && c.end.startsWith("+") ? c.end : null })}
        />
      )}
    </div>
  );
}

function NewClient({ initial, onAdded, onCancel }: {
  initial: string; onAdded: (client: PickedClient) => void; onCancel: () => void;
}) {
  const t = useTranslations();
  const isPhone = /^[\d+\s()-]{6,}$/u.test(initial.trim());
  const [first = "", ...rest] = isPhone ? [""] : initial.trim().split(/\s+/u);
  const [form, setForm] = useState({ firstName: first, lastName: rest.join(" "), phone: isPhone ? initial.trim() : "", email: "" });
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = (allowDuplicate: boolean) =>
    start(async () => {
      const result = await saveClientAction({ ...form, allowDuplicate });
      if (result.ok) onAdded(result.data);
      else setFailure(result);
    });
  const field = (key: keyof typeof form, type = "text") => (
    <Field label={t(`clinic.client.${key}`)} required={key === "firstName"}>
      <input type={type} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputClass} autoComplete="off" />
    </Field>
  );
  return (
    <div className="flex flex-col gap-2.5 rounded border border-line bg-surface p-3">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {field("firstName")}{field("lastName")}{field("phone", "tel")}{field("email", "email")}
      </div>
      <Refusal failure={failure} />
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={neutral} onClick={onCancel}>{t("common.cancel")}</button>
        {failure?.code === "client_phone_exists" && (
          <button type="button" className={outline} disabled={busy} onClick={() => save(true)}>{t("clinic.client.addAnyway")}</button>
        )}
        <button type="button" className={primary} disabled={busy} onClick={() => save(false)}>{t("clinic.client.add")}</button>
      </div>
    </div>
  );
}
