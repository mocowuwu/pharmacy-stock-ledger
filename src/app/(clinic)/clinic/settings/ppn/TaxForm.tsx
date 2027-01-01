"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { changeSettingsAction } from "../../setup-actions";
import { Radios, Switch } from "../../../_ui/fields";
import { SaveLine } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";

type Tax = { taxEnabled: boolean; taxMode: "inclusive" | "exclusive" };

export function TaxForm({ initial }: { initial: Tax }) {
  const t = useTranslations();
  const [form, setForm] = useState(initial);
  const dirty = form.taxEnabled !== initial.taxEnabled || form.taxMode !== initial.taxMode;
  return (
    <>
      <Panel title={t("settings.tax")}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          <Switch on={form.taxEnabled} onChange={(taxEnabled) => setForm({ ...form, taxEnabled })}><span className="font-medium">{t("settings.taxEnabled")}</span><span className="block text-muted">{t("settings.module.taxHint")}</span></Switch>
          {form.taxEnabled && (
            <div>
              <p className="text-sm text-muted">{t("settings.taxMode")}</p>
              <Radios
                label={t("settings.taxMode")} value={form.taxMode} onChange={(taxMode) => setForm({ ...form, taxMode })}
                options={[{ value: "exclusive", label: t("settings.taxExclusive") }, { value: "inclusive", label: t("settings.taxInclusive") }]}
              />
            </div>
          )}
        </div>
      </Panel>
      <SaveLine dirty={dirty} save={() => changeSettingsAction(form)} />
    </>
  );
}
