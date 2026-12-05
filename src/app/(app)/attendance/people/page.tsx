import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listAttendees, reviewCount } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { headers } from "next/headers";
import { attendanceInstallLink } from "@/lib/attendance/address";
import { Card, Chip, EmptyState, PageHeader, SectionHeading, buttonPrimary } from "@/components/ui";
import { AttendanceNav } from "../parts";

export default async function PeoplePage() {
  const session = await requirePermission("attendance.view");
  const t = await getTranslations("attendance");
  const [people, waiting] = await Promise.all([
    listAttendees(),
    can(session.grant, "attendance.approve") ? reviewCount() : Promise.resolve(0),
  ]);
  const installLink = attendanceInstallLink(await headers());
  const byClinic = new Map<string, typeof people>();
  for (const person of people) {
    const key = person.clinicName ?? t("people.noClinic");
    byClinic.set(key, [...(byClinic.get(key) ?? []), person]);
  }

  return (
    <>
      <PageHeader
        title={t("people.title")}
        subtitle={t("people.subtitle")}
        actions={
          can(session.grant, "attendance.manage") && (
            <Link href="/attendance/people/new" className={buttonPrimary}>
              {t("people.add")}
            </Link>
          )
        }
      />
      <AttendanceNav grant={session.grant} current="people" waiting={waiting} />

      <Card className="mb-6 p-5">
        <SectionHeading>{t("people.installTitle")}</SectionHeading>
        <p className="text-sm text-muted">{t("people.installHelp")}</p>
        <p className="mt-2 w-fit rounded-lg border border-rule bg-surface-2 px-3 py-2 font-mono text-sm break-all select-all">
          {installLink}
        </p>
      </Card>

      {people.length === 0 ? (
        <EmptyState title={t("people.empty")} body={t("people.emptyBody")} />
      ) : (
        [...byClinic.entries()].map(([clinic, staff]) => (
          <section key={clinic} className="mb-6">
            <SectionHeading>{clinic}</SectionHeading>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {staff.map((person) => (
                <li key={person.id}>
                  <Link href={`/attendance/people/${person.id}`} className="block h-full">
                    <Card className="h-full p-4 transition-colors hover:border-accent/50">
                      <p className="font-medium">{person.fullName}</p>
                      <p className="text-sm text-faint">@{person.username}</p>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {person.phone ? <Chip tone="accent">{person.phone}</Chip> : <Chip>{t("noPhone")}</Chip>}
                        {person.waiting > 0 && <Chip tone="warning">{t("phoneWaiting")}</Chip>}
                        {person.status === "suspended" && <Chip tone="critical">{t("suspended")}</Chip>}
                        {person.mustChangePassword && <Chip>{t("people.mustChangeChip")}</Chip>}
                      </div>
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}
