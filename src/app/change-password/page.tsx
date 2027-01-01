import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/dal/session";
import { EntryFrame } from "../login/EntryFrame";
import { ChangePasswordForm } from "./ChangePasswordForm";

export default async function ChangePasswordPage() {
  const session = await requireSession({ allowPendingPasswordChange: true, allowAttendee: true });
  const t = await getTranslations("auth");

  return (
    <EntryFrame
      title={t("changePasswordTitle")}
      hint={<>{session.user.mustChangePassword && <p>{t("changePasswordIntro")}</p>}<p>{session.user.fullName} (@{session.user.username})</p></>}
    >
      <ChangePasswordForm mayLeave={!session.user.mustChangePassword} />
    </EntryFrame>
  );
}
