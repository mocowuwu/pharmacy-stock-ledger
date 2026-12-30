"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/components/ui";
import { saveClientAction, searchClientsAction } from "../clinic/actions";
import type { Failure } from "../clinic/result";
import { Icon } from "./icons";
import { outline, pill, plain, Refusal } from "./parts";

export type PickedClient = { id: string; name: string; phone: string | null };

/** Finds a client by name or phone, or adds one without leaving the booking. */
export function ClientPicker({
  value, onChange, canAdd, autoFocus = false,
}: {
  value: PickedClient | null;
  onChange: (client: PickedClient | null) => void;
  canAdd: boolean;
  autoFocus?: boolean;
}) {
  const t = useTranslations();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Array<{ id: string; firstName: string; lastName: string; phone: string | null; clientNumber: string }>>([]);
  const [adding, setAdding] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    const text = query.trim();
    const run = ++latest.current;
    const timer = setTimeout(async () => {
      const result = text.length >= 2 ? await searchClientsAction(text) : null;
      // A slow answer to an earlier keystroke must not replace a later one.
      if (run === latest.current) setFound(result?.ok ? result.data : []);
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  if (value) {
    return (
      <div className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-rule bg-surface-2 pl-3.5">
        <span className="min-w-0 truncate py-1.5">
          <span className="font-medium">{value.name}</span>
          {value.phone && <span className="tabular ml-2 text-sm text-muted">{value.phone}</span>}
        </span>
        <button type="button" className={plain} onClick={() => onChange(null)}>{t("clinic.client.change")}</button>
      </div>
    );
  }
  if (adding) {
    return (
      <NewClient
        initial={query}
        onCancel={() => setAdding(false)}
        onAdded={(client) => {
          setAdding(false);
          setQuery("");
          onChange(client);
        }}
      />
    );
  }
  return (
    <div>
      <div className="relative">
        <Icon name="search" size={18} className="pointer-events-none absolute top-3.5 left-3 text-faint" />
        <input
          type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus={autoFocus}
          placeholder={t("clinic.client.search")} aria-label={t("clinic.client.search")} className={`${inputClass} pl-10`}
        />
      </div>
      {found.length > 0 && (
        <ul className="mt-1 max-h-60 divide-y divide-rule overflow-y-auto rounded-md border border-rule">
          {found.map((c) => {
            const name = `${c.firstName} ${c.lastName}`.trim();
            return (
              <li key={c.id}>
                <button
                  type="button" onClick={() => { onChange({ id: c.id, name, phone: c.phone }); setQuery(""); }}
                  className="flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-2 text-left hover:bg-accent-soft"
                >
                  <span className="truncate font-medium">{name}</span>
                  <span className="tabular shrink-0 text-sm text-muted">{c.phone ?? c.clientNumber}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {canAdd && (
        <button type="button" className={`${plain} mt-1`} onClick={() => setAdding(true)}>
          <Icon name="plus" size={16} /> {t("clinic.client.new")}
        </button>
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
    <input
      type={type} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      placeholder={t(`clinic.client.${key}`)} aria-label={t(`clinic.client.${key}`)} className={inputClass} autoComplete="off"
    />
  );
  return (
    <div className="flex flex-col gap-2.5 rounded-md border border-rule bg-surface-2 p-3">
      <div className="grid gap-2.5 sm:grid-cols-2">
        {field("firstName")}{field("lastName")}{field("phone", "tel")}{field("email", "email")}
      </div>
      <Refusal failure={failure} />
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={plain} onClick={onCancel}>{t("common.cancel")}</button>
        {failure?.code === "client_phone_exists" && (
          <button type="button" className={outline} disabled={busy} onClick={() => save(true)}>{t("clinic.client.addAnyway")}</button>
        )}
        <button type="button" className={pill} disabled={busy} onClick={() => save(false)}>{t("clinic.client.add")}</button>
      </div>
    </div>
  );
}
