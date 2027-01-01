"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { submitFormAction } from "../../../actions";
import { FormFill, formBody, type FillableForm, type KnownDetails } from "../../../../_ui/FormFill";
import { primary, plain } from "../../../../_ui/styles";

/**
 * Handed to the client on the clinic's own tablet or phone. It covers the menu,
 * so the person holding it sees the form and nothing else.
 */
export function Fill({ form, client, ticketId, brand, logo, known }: {
  form: FillableForm; client: { id: string; name: string }; ticketId: string | null; brand: string; logo: string | null; known: KnownDetails;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [done, setDone] = useState(false);
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
      <div className="flex min-h-full flex-col">
        {done ? (
          <div className="m-auto flex flex-col items-center gap-3 p-4 text-center">
            <p className="text-2xl">{t("clinic.form.thanks", { name: client.name })}</p>
            <p className="text-muted">{t("clinic.form.handBack")}</p>
            <button type="button" className={primary} onClick={() => router.back()}>{t("clinic.form.finish")}</button>
          </div>
        ) : (
          <>
            <div className="flex min-h-12 items-center justify-between gap-2 border-b border-rule bg-surface px-4 text-sm"><span className="font-medium">{client.name}</span><button type="button" className={plain} onClick={() => router.back()}>{t("common.cancel")}</button></div>
            <FormFill
              form={form} brand={brand} logo={logo} known={known} onDone={() => setDone(true)}
              send={(answers, files) => submitFormAction(formBody(answers, files, { formId: form.id, clientId: client.id, ticketId: ticketId ?? "" }))}
            />
          </>
        )}
      </div>
    </div>
  );
}
