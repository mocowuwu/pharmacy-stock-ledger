import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Alert } from "@/app/(clinic)/_ui/form";
import { can } from "@/lib/auth/permissions";
import { VISIT_MESSAGES } from "@/lib/clinic/enums";
import { translator, wordsFor } from "@/lib/clinic/messages";
import { sendingState } from "@/lib/dal/clinic/messages";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { MessageSettings } from "./MessageSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.messages") };
}

export default async function MessageSettingsPage() {
  const session = await requirePermission("clinic.manage");
  const [t, options, state, settings] = await Promise.all([getTranslations(), readClinicOptions(), sendingState(), getSettings()]);
  // The words clients get are in the receipt's language, whatever language this screen is in.
  const words = translator(settings.receiptLocale as "id" | "en");
  const usual = Object.fromEntries([...VISIT_MESSAGES, "form"].map((k) => [k, wordsFor(words, k, { subject: null, body: null })]));
  return (
    <>
      {!state.mail && (
        <Alert tone="notice">
          {t("clinic.message.mailOff")} {can(session.grant, "settings.manage") && <Link href="/clinic/settings/mail" className="font-semibold underline">{t("clinic.message.mailSetup")}</Link>}
        </Alert>
      )}
      <MessageSettings initial={options.messages} usual={usual} mail={state.mail} site={state.links} color={options.site.color} mayEditClients={can(session.grant, "clinic.clients")} />
      <p className="text-sm text-muted">{t("clinic.message.intro")}</p>
    </>
  );
}
