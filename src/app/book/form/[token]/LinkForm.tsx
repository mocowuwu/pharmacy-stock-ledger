"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { FormFill, formBody, type FillableForm, type KnownDetails } from "@/app/(clinic)/_ui/FormFill";
import { answerFormAction } from "../../actions";

export function LinkForm({ token, name, form, known, brand, logo }: { token: string; name: string; form: FillableForm; known: KnownDetails; brand: string; logo: string | null }) {
  const t = useTranslations();
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <div className="m-auto px-4 pb-24 text-center" role="status">
        <h1 className="text-2xl font-semibold">{t("clinic.form.thanks", { name })}</h1>
        <p className="mt-2 text-muted">{t("clinic.form.received", { clinic: brand })}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col">
      <FormFill form={form} brand={brand} logo={logo} known={known} send={(answers, files) => answerFormAction(token, formBody(answers, files))} onDone={() => { setDone(true); window.scrollTo({ top: 0 }); }} />
    </div>
  );
}
