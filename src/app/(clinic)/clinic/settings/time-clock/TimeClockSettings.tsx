"use client";

import { useTranslations } from "next-intl";
import type { ClinicOptions } from "@/lib/clinic/options";
import { YesNo } from "../../../_ui/fields";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";

export function TimeClockSettings({ initial }: { initial: ClinicOptions["timeClock"] }) {
  const t = useTranslations();
  return (
    <OptionForm section="timeClock" initial={initial}>
      {(value, set) => (
        <Panel title={t("clinic.nav.timeClock")}>
          <div className="px-5 pb-5">
            <YesNo on={value.button} onChange={(button) => set({ button })}>{t("clinic.settings.clockButton")}</YesNo>
            <p className="mt-2 text-sm text-muted">{t("clinic.settings.clockButtonHint")}</p>
          </div>
        </Panel>
      )}
    </OptionForm>
  );
}
