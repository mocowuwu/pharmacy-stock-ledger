import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { getUser } from "@/lib/dal/users";
import { requirePermission } from "@/lib/dal/session";
import { formatDateTime } from "@/lib/format/date";
import { column } from "../../../../_ui/styles";
import { EmployeeHead } from "../Head";
import { loadEmployee } from "../load";
import { Account } from "./Account";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.employee.tab.account") };
}

/** How somebody signs in: their name, a new password, and whether they still may. */
export default async function EmployeeAccountPage({ params }: PageProps<"/clinic/employees/[id]/account">) {
  const session = await requirePermission("users.manage");
  const [t, locale, data] = [await getTranslations(), (await getLocale()) as "id" | "en", await loadEmployee(params, "account")];
  const user = await getUser(data.id);
  if (!user) notFound();
  const notes = [
    user.status === "suspended" ? t("users.suspended") : null,
    user.lockedUntil && user.lockedUntil > new Date() ? t("users.lockedOut", { time: formatDateTime(user.lockedUntil, locale) }) : null,
    user.mustChangePassword ? t("users.mustChange") : null,
  ].filter((x) => x != null);
  return (
    <>
      <EmployeeHead data={data} />
      <div className={column}>
        <Account
          id={user.id} notes={notes} signedIn={user.activeSessions} suspended={user.status === "suspended"}
          lastLogin={user.lastLoginAt ? formatDateTime(user.lastLoginAt, locale) : null}
          // Nobody else touches the owner's account, and nobody shuts themselves out.
          mayEdit={!user.isOwner || session.user.isOwner} maySuspend={!user.isOwner && user.id !== session.user.id}
          initial={{
            fullName: user.fullName, username: user.username, locale: user.locale === "en" ? "en" : "id",
            isPharmacist: user.isPharmacist, sipaNumber: user.sipaNumber ?? "", straNumber: user.straNumber ?? "",
          }}
        />
      </div>
    </>
  );
}
