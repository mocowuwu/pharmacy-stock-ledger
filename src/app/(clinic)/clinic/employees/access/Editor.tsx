"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { SENSITIVE_PERMISSIONS } from "@/lib/auth/permissions";
import { Check, Radios } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Panel } from "../../../_ui/parts";
import { outline } from "../../../_ui/styles";
import { ACCESS_MODULES } from "./modules";

/** What somebody may do, a module at a time: the list at the left, the one chosen beside it. On a phone it opens under its own line. */
export function AccessEditor({ value, onChange }: { value: readonly string[]; onChange: (permissions: string[]) => void }) {
  const t = useTranslations();
  const [open, setOpen] = useState("book");
  const has = new Set(value);
  const name = (m: (typeof ACCESS_MODULES)[number]) => t(m.pharmacy ? `permissionGroup.${m.key}` : `clinic.access.module.${m.key}`);
  const detail = (m: (typeof ACCESS_MODULES)[number]) => {
    const on = m.permissions.some((p) => has.has(p));
    const without = value.filter((p) => !(m.permissions as readonly string[]).includes(p));
    return (
      <div className="px-5 py-3">
        <div className="mb-2 flex flex-wrap items-center gap-x-6 border-b border-rule pb-1">
          <h3 className="text-sm font-medium">{name(m)}</h3>
          <Radios inline label={name(m)} value={on ? "on" : "off"} options={[{ value: "off", label: t("clinic.access.off") }, { value: "on", label: t("clinic.access.enable") }]} onChange={(v) => onChange(v === "on" ? [...without, ...m.permissions] : without)} />
        </div>
        {m.permissions.map((p) => (
          <Check key={p} checked={has.has(p)} onChange={(tick) => onChange(tick ? [...value, p] : value.filter((x) => x !== p))}>
            {t(`permission.${p}`)}{SENSITIVE_PERMISSIONS.includes(p) && <span className="ml-1.5 text-warning-ink" title={t("users.sensitiveWarning")}>•</span>}
          </Check>
        ))}
      </div>
    );
  };
  const chosen = ACCESS_MODULES.find((m) => m.key === open);
  return (
    <Panel title={t("clinic.access.customize")} actions={<button type="button" className={outline} disabled={value.length === 0} onClick={() => onChange([])}>{t("clinic.access.uncheckAll")}</button>}>
      <div className="mt-2 grid border-t border-rule md:grid-cols-[17rem_1fr]">
        <ul className="border-rule md:border-r">
          {ACCESS_MODULES.map((m, i) => {
            const on = m.permissions.some((p) => has.has(p));
            const current = m.key === open;
            return (
              <li key={m.key} className="border-b border-rule last:border-b-0">
                {(i === 0 || m.pharmacy !== ACCESS_MODULES[i - 1].pharmacy) && <p className="bg-strip px-5 py-1.5 text-xs text-muted">{t(m.pharmacy ? "clinic.access.pharmacy" : "clinic.access.clinic")}</p>}
                <button type="button" aria-expanded={current} onClick={() => setOpen(current && window.innerWidth < 768 ? "" : m.key)} className={`flex min-h-11 w-full items-center gap-3 px-5 text-left text-sm ${current ? "bg-accent-soft" : "hover:bg-surface-2"}`}>
                  <Icon name={m.icon} size={18} className="shrink-0 text-(--clinic-icon)" />
                  <span className="min-w-0 flex-1">{name(m)}</span>
                  <span className={`flex items-center gap-1.5 text-xs ${on ? "" : "text-faint"}`}>
                    <span aria-hidden="true" className={`flex h-4 w-4 items-center justify-center rounded-full ${on ? "bg-[#1f8a35] text-white" : "border border-line"}`}>{on && <Icon name="check" size={12} />}</span>
                    {t(on ? "clinic.access.enabled" : "clinic.access.off")}
                  </span>
                  <Icon name="right" size={16} className="shrink-0 text-muted max-md:rotate-90" />
                </button>
                {current && <div className="md:hidden">{detail(m)}</div>}
              </li>
            );
          })}
        </ul>
        <div className="max-md:hidden">{chosen && detail(chosen)}</div>
      </div>
    </Panel>
  );
}
