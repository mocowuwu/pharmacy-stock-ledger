import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listClinics, reviewCount } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { Card, Chip, EmptyState, PageHeader, buttonPrimary } from "@/components/ui";
import { AttendanceNav } from "../parts";

export default async function ClinicsPage({ searchParams }: PageProps<"/attendance/clinics">) {
  const session = await requirePermission("attendance.view");
  const t = await getTranslations("attendance");
  const query = await searchParams;
  const showArchived = query.archived === "1";
  const canManage = can(session.grant, "attendance.manage");
  const [clinics, waiting] = await Promise.all([
    listClinics({ includeArchived: showArchived }),
    can(session.grant, "attendance.approve") ? reviewCount() : Promise.resolve(0),
  ]);

  return (
    <>
      <PageHeader
        title={t("clinics.title")}
        subtitle={t("clinics.subtitle")}
        actions={
          canManage && (
            <Link href="/attendance/clinics/new" className={buttonPrimary}>
              {t("clinics.add")}
            </Link>
          )
        }
      />
      <AttendanceNav grant={session.grant} current="clinics" waiting={waiting} />
      {clinics.length === 0 ? (
        <EmptyState title={t("noClinics")} body={t("noClinicsBody")} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {clinics.map((clinic) => (
            <li key={clinic.id}>
              <Link href={`/attendance/clinics/${clinic.id}`} className="block h-full">
                <Card className="h-full p-5 transition-colors hover:border-accent/50">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium">{clinic.name}</p>
                    {clinic.archivedAt && <Chip>{t("clinics.archived")}</Chip>}
                  </div>
                  {clinic.address && <p className="mt-1 text-sm text-muted">{clinic.address}</p>}
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <Chip tone="accent">{t("clinics.people", { count: clinic.people })}</Chip>
                    <Chip>{t("metres", { m: clinic.radiusM })}</Chip>
                    <Chip>{t("clinics.graceShort", { minutes: clinic.graceMinutes })}</Chip>
                  </div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-6 text-sm">
        <Link href={showArchived ? "/attendance/clinics" : "/attendance/clinics?archived=1"} className="text-accent underline underline-offset-2">
          {showArchived ? t("clinics.hideArchived") : t("clinics.showArchived")}
        </Link>
      </p>
    </>
  );
}
