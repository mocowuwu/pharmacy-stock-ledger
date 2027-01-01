"use client";

import { useTranslations } from "next-intl";
import type { ClinicOptions } from "@/lib/clinic/options";
import { Icon, type IconName } from "../../../_ui/icons";
import { USUAL_BAR } from "../../../_ui/nav";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { iconButton, outline, plain } from "../../../_ui/styles";

const MOST = 10;

/** Which icons stand in the bar, and in what order. The rest are one tap away under More. */
export function MenuSettings({ initial, entries }: { initial: ClinicOptions["navigation"]; entries: Array<{ key: string; icon: IconName; label: string }> }) {
  const t = useTranslations();
  return (
    <OptionForm section="navigation" initial={initial}>
      {(value, set) => {
        const bar = (value.bar ?? USUAL_BAR).filter((key) => entries.some((e) => e.key === key));
        const move = (from: number, to: number) => {
          const next = [...bar];
          next.splice(to, 0, ...next.splice(from, 1));
          set({ bar: next });
        };
        return (
          <Panel title={t("clinic.settings.menu")}>
            <div className="flex flex-col gap-3 px-5 pb-5">
            <p className="text-sm">{t("clinic.settings.menuHint")}</p>
            <ol className="divide-y divide-rule rounded-sm border border-line">
              {bar.map((key, i) => {
                const entry = entries.find((e) => e.key === key)!;
                return (
                  <li key={key} className="flex items-center gap-1 pl-3 text-sm">
                    <Icon name={entry.icon} size={20} className="mr-2 shrink-0 text-clinic-icon" />
                    <span className="min-w-0 flex-1">{entry.label}</span>
                    <button type="button" className={iconButton} disabled={i === 0} aria-label={t("clinic.settings.moveUp")} onClick={() => move(i, i - 1)}><Icon name="left" size={16} className="rotate-90" /></button>
                    <button type="button" className={iconButton} disabled={i === bar.length - 1} aria-label={t("clinic.settings.moveDown")} onClick={() => move(i, i + 1)}><Icon name="right" size={16} className="rotate-90" /></button>
                    <button type="button" className={iconButton} disabled={bar.length === 1} aria-label={t("clinic.settings.toMore", { name: entry.label })} onClick={() => set({ bar: bar.filter((x) => x !== key) })}><Icon name="close" size={16} /></button>
                  </li>
                );
              })}
            </ol>
            <fieldset>
              <legend className="mb-1.5 text-xs text-muted">{t("clinic.settings.underMore")}</legend>
              <div className="flex flex-wrap gap-2">
                {entries.filter((e) => !bar.includes(e.key)).map((e) => (
                  <button key={e.key} type="button" className={outline} disabled={bar.length >= MOST} onClick={() => set({ bar: [...bar, e.key] })}><Icon name="plus" size={16} /> {e.label}</button>
                ))}
              </div>
            </fieldset>
            {value.bar && <button type="button" className={`${plain} self-start`} onClick={() => set({ bar: null })}>{t("clinic.settings.usualMenu")}</button>}
            </div>
          </Panel>
        );
      }}
    </OptionForm>
  );
}
