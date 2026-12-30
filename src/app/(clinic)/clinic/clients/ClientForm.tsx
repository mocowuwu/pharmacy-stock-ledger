"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/components/ui";
import type { ClientInput } from "@/lib/clinic/clients";
import { saveClientAction } from "../actions";
import type { Failure } from "../result";
import { ClientPicker, type PickedClient } from "../../_ui/ClientPicker";
import { Check } from "../../_ui/fields";
import { outline, Panel, pill, plain, Refusal } from "../../_ui/parts";

export function ClientForm({ id, initial, referrer }: { id: string | null; initial: ClientInput; referrer: PickedClient | null }) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState<ClientInput>(initial);
  const [referred, setReferred] = useState(referrer);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = (allowDuplicate: boolean) =>
    start(async () => {
      const result = await saveClientAction({ ...form, referredBy: referred?.id ?? null, id, allowDuplicate });
      if (result.ok) router.push(`/clinic/clients/${result.data.id}`);
      else setFailure(result);
    });
  const text = (key: "firstName" | "lastName" | "phone" | "email" | "address" | "city" | "category" | "heardFrom" | "birthday", type = "text", required = false) => (
    <Field label={t(`clinic.client.${key}`)} required={required}>
      <input type={type} value={form[key] ?? ""} maxLength={300} autoComplete="off" onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputClass} />
    </Field>
  );
  return (
    <Panel>
      <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        {text("firstName", "text", true)}{text("lastName")}
        {text("phone", "tel")}{text("email", "email")}
        {text("birthday", "date")}{text("city")}
        <div className="sm:col-span-2">{text("address")}</div>
        {text("category")}{text("heardFrom")}
        <Field label={t("clinic.client.remindBy")}>
          <select value={form.remindBy} onChange={(e) => setForm({ ...form, remindBy: e.target.value as ClientInput["remindBy"] })} className={inputClass}>
            {(["whatsapp", "email", "none"] as const).map((c) => <option key={c} value={c}>{t(`clinic.channel.${c}`)}</option>)}
          </select>
        </Field>
        <Field label={t("clinic.client.referredBy")}><ClientPicker value={referred} onChange={setReferred} canAdd={false} /></Field>
        <div className="sm:col-span-2"><Check checked={form.promoOptIn ?? false} onChange={(promoOptIn) => setForm({ ...form, promoOptIn })}>{t("clinic.client.promo")}</Check></div>
        <div className="sm:col-span-2"><Refusal failure={failure} /></div>
      </div>
      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] flex flex-wrap justify-end gap-2 rounded-b-lg border-t border-rule bg-surface px-4 py-3 md:bottom-0">
        <button type="button" className={plain} onClick={() => router.back()}>{t("common.cancel")}</button>
        {failure?.code === "client_phone_exists" && <button type="button" className={outline} disabled={busy} onClick={() => save(true)}>{t("clinic.client.addAnyway")}</button>}
        <button type="button" className={pill} disabled={busy} onClick={() => save(false)}>{t("common.save")}</button>
      </div>
    </Panel>
  );
}
