"use client";

import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { ClinicOptions } from "@/lib/clinic/options";
import { YesNo } from "../../../_ui/fields";
import { OptionForm } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { PictureField, type Picture } from "../../../_ui/PictureField";

export function ReceiptSettings({ initial, logo }: { initial: ClinicOptions["receipt"]; logo: Picture | null }) {
  const t = useTranslations();
  return (
    <OptionForm section="receipt" initial={initial}>
      {(value, set) => (
        <Panel title={t("clinic.settings.item.receipts")}>
          <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
            <PictureField kind="logo" pictures={logo ? [logo] : []} label={t("clinic.picture.logo")} hint={t("clinic.settings.receiptLogoHint")} />
            <YesNo on={value.logo} onChange={(on) => set({ logo: on })}>{t("clinic.settings.receiptLogo")}</YesNo>
            <Field label={t("clinic.settings.receiptNote")} hint={t("clinic.settings.receiptNoteHint")}>
              <textarea rows={3} value={value.note ?? ""} maxLength={500} onChange={(e) => set({ note: e.target.value || null })} className={inputClass} />
            </Field>
          </div>
        </Panel>
      )}
    </OptionForm>
  );
}
