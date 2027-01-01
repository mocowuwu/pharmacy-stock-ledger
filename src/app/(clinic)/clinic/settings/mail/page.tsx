import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getSettings, mailSettings } from "@/lib/dal/settings";
import { requirePermission } from "@/lib/dal/session";
import { MailForm } from "./MailForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.mail") };
}

export default async function MailPage() {
  await requirePermission("settings.manage");
  const [s, mail] = [await getSettings(), await mailSettings()];
  return (
    <MailForm
      // Only whether there is a password, never the password.
      stored={mail.hasPassword}
      initial={{
        smtpHost: mail.host ?? "", smtpPort: mail.port, smtpUser: mail.user ?? "", smtpPassword: "", smtpFrom: mail.from ?? "", smtpSecure: mail.secure,
        digestEnabled: s.digestEnabled, digestEmail: s.digestEmail ?? "", digestHour: s.digestHour,
      }}
    />
  );
}
