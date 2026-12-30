"use client";

import { useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import { formatMoney } from "@/lib/format/money";
import { Combo, Picked, type Choice } from "../../_ui/Combo";
import { duration } from "../../_ui/time";
import type { BookingChoices } from "./shared";

export const serviceChoices = (choices: BookingChoices): Choice[] =>
  choices.services.map((s) => ({ id: s.id, name: s.name, group: s.category, end: `${duration(s.minutes)} · ${formatMoney(s.price)}` }));

/** One service, typed and picked. `any` leaves it open which. */
export function ServiceSelect({ choices, value, onChange, any }: {
  choices: BookingChoices; value: string; onChange: (id: string) => void; any?: boolean;
}) {
  const t = useTranslations();
  const chosen = choices.services.find((s) => s.id === value);
  if (chosen) return <Picked label={t("clinic.book.removeService")} onClear={() => onChange("")}>{chosen.name}</Picked>;
  return <Combo label={t("clinic.book.what")} placeholder={t(any ? "clinic.book.anyService" : "clinic.book.typeService")} options={serviceChoices(choices)} onPick={(s) => onChange(s.id)} />;
}

export function EmployeeSelect({ choices, value, onChange, serviceId, any }: {
  choices: BookingChoices; value: string; onChange: (id: string) => void; serviceId?: string;
  /** Allows nobody in particular; text says what that is called here. */
  any?: boolean | string;
}) {
  const t = useTranslations();
  const able = choices.services.find((s) => s.id === serviceId)?.employeeIds;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={t("clinic.book.which")} className={inputClass}>
      {any && <option value="">{typeof any === "string" ? any : t("clinic.book.anyEmployee")}</option>}
      {choices.employees.map((e) => (
        <option key={e.id} value={e.id}>{e.name}{able && !able.includes(e.id) ? ` (${t("clinic.book.notTheirService")})` : ""}</option>
      ))}
    </select>
  );
}

export function TypeSelect({ value, onChange, types, className = inputClass }: { value: string; onChange: (v: string) => void; types: string[]; className?: string }) {
  const t = useTranslations();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={t("clinic.book.type")} className={className}>
      <option value="">{t("clinic.book.noType")}</option>
      {[...new Set([...types, ...(value ? [value] : [])])].map((name) => <option key={name} value={name}>{name}</option>)}
    </select>
  );
}
