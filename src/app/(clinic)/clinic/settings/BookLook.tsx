"use client";

import { useTranslations } from "next-intl";
import { CONFIRMATIONS, TILE_FILLS, type TileFill } from "@/lib/clinic/enums";
import type { ClinicOptions } from "@/lib/clinic/options";
import { ColorField, Radios } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { OptionForm } from "../../_ui/OptionForm";
import { Panel } from "../../_ui/parts";
import { iconButton } from "../../_ui/styles";

/** How the book is coloured, and what a returning client is charged. */
export function BookLook({ initial, types }: { initial: ClinicOptions["book"]; types: string[] }) {
  const t = useTranslations();
  return (
    <OptionForm section="book" initial={initial}>
      {(value, set) => {
        const order = [...value.fill, ...TILE_FILLS.filter((f) => !value.fill.includes(f))];
        const move = (fill: TileFill, by: number) => {
          const next = [...value.fill];
          const at = next.indexOf(fill);
          [next[at], next[at + by]] = [next[at + by], next[at]];
          set({ fill: next });
        };
        const colour = <K extends "typeColors" | "confirmationColors">(key: K, name: string, hex: string | null) => {
          const next: Record<string, string> = { ...value[key] };
          if (hex) next[name] = hex;
          else delete next[name];
          set({ [key]: next });
        };
        return (
          <>
            <Panel title={t("clinic.settings.fill")}>
              <div className="px-5 pb-5">
              <p className="mb-2 text-sm">{t("clinic.settings.fillHint")}</p>
              <ol className="divide-y divide-rule rounded-sm border border-line pl-3">
                {order.map((fill) => {
                  const at = value.fill.indexOf(fill);
                  return (
                    <li key={fill} className="flex min-h-11 items-center gap-1">
                      <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-2.5 text-sm">
                        <input type="checkbox" checked={at >= 0} className="h-5 w-5 accent-[var(--accent)]" onChange={(e) => set({ fill: e.target.checked ? [...value.fill, fill] : value.fill.filter((f) => f !== fill) })} />
                        {t(`clinic.settings.fillBy.${fill}`)}
                      </label>
                      {at > 0 && <button type="button" className={iconButton} aria-label={t("clinic.settings.fillUp", { name: t(`clinic.settings.fillBy.${fill}`) })} onClick={() => move(fill, -1)}><Icon name="down" size={16} className="rotate-180" /></button>}
                      {at >= 0 && at < value.fill.length - 1 && <button type="button" className={iconButton} aria-label={t("clinic.settings.fillDown", { name: t(`clinic.settings.fillBy.${fill}`) })} onClick={() => move(fill, 1)}><Icon name="down" size={16} /></button>}
                    </li>
                  );
                })}
              </ol>
              </div>
            </Panel>
            {types.length > 0 && (
              <Panel title={t("clinic.settings.typeColors")}>
                <div className="px-5 pb-5">
                  <p className="mb-2.5 text-sm">{t("clinic.settings.typeColorsHint")}</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{types.map((x) => <ColorField key={x} label={x} value={value.typeColors[x] ?? null} onChange={(hex) => colour("typeColors", x, hex)} />)}</div>
                </div>
              </Panel>
            )}
            <Panel title={t("clinic.settings.confirmationColors")}>
              <div className="grid grid-cols-2 gap-3 px-5 pt-1 pb-5 sm:grid-cols-3">{CONFIRMATIONS.map((x) => <ColorField key={x} label={t(`clinic.confirmation.${x}`)} value={value.confirmationColors[x] ?? null} onChange={(hex) => colour("confirmationColors", x, hex)} />)}</div>
            </Panel>
            <Panel title={t("clinic.settings.previousPrice")}>
              <div className="px-5 pb-4">
                <p className="mb-1 text-sm">{t("clinic.settings.previousPriceHint")}</p>
                <Radios label={t("clinic.settings.previousPrice")} value={value.previousPrice} options={(["off", "ask", "on"] as const).map((x) => ({ value: x, label: t(`clinic.settings.previous.${x}`) }))} onChange={(previousPrice) => set({ previousPrice })} />
              </div>
            </Panel>
          </>
        );
      }}
    </OptionForm>
  );
}
