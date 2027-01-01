import Link from "next/link";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listAttendees, listClinics, reviewCount, unlinkedAttendees } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { attendanceInstallLink } from "@/lib/attendance/address";
import { Alert, Card, Chip, EmptyState, buttonPrimary, buttonSecondary, inputClass } from "../_ui/pieces";
import { connectStaffAction } from "../actions";
import { AttendanceHead, body } from "../parts";
import { Avatar, CopyField } from "../_ui/bits";
import { weekSummary } from "../_ui/week-summary";

type Person = Awaited<ReturnType<typeof listAttendees>>[number];

/**
 * The team, the way the pharmacy thinks of it: clinic by clinic, each with
 * its hours and the people who work there, and a button that adds someone
 * straight to that clinic. A person still belongs to exactly one clinic and
 * can be moved, or given their own week, from their settings.
 */
export default async function ClinicsPage({ searchParams }: PageProps<"/clinic/attendance/places">) {
  const session = await requirePermission("attendance.view");
  const t = await getTranslations("attendance");
  const query = await searchParams;
  const showArchived = query.archived === "1";
  const canManage = can(session.grant, "attendance.manage");
  const mayAdd = can(session.grant, "clinic.manage");
  const [clinics, people, waiting, unlinked] = await Promise.all([
    listClinics({ includeArchived: showArchived }),
    listAttendees(),
    can(session.grant, "attendance.approve") ? reviewCount() : Promise.resolve(0),
    unlinkedAttendees(),
  ]);
  const offList = new Set(unlinked.people.map((p) => p.id));
  const installLink = attendanceInstallLink(await headers());

  const q = typeof query.q === "string" ? query.q.trim() : "";
  const needle = q.toLocaleLowerCase();
  const matches = (p: Person) =>
    !needle || p.fullName.toLocaleLowerCase().includes(needle) || p.username.toLocaleLowerCase().includes(needle);
  const shown = people.filter(matches);
  const inClinic = (id: string | null) => shown.filter((p) => p.clinicId === id);
  const known = new Set(clinics.map((c) => c.id));
  const unassigned = shown.filter((p) => !p.clinicId || !known.has(p.clinicId));
  const dayName = (d: number) => t(`week.short${d}` as "week.short1");

  return (
    <>
      <AttendanceHead
        grant={session.grant}
        waiting={waiting}
        actions={
          canManage && (
            <Link href="/clinic/attendance/places/new" className={buttonSecondary}>
              + {t("clinics.add")}
            </Link>
          )
        }
      >
        <p className="text-sm text-muted">{t("clinics.subtitle")}</p>
      </AttendanceHead>
      <div className={body}>
      {typeof query.error === "string" && <Alert className="mb-5">{t(`errors.${query.error as "unknown"}`)}</Alert>}

      {canManage && unlinked.people.length > 0 && (
        <Card className="mb-5 overflow-hidden border-warning/40">
          <div className="border-b border-rule px-5 py-4">
            <h2 className="text-lg font-semibold">{t("connect.title", { count: unlinked.people.length })}</h2>
            <p className="mt-0.5 text-sm text-muted">{t("connect.help")}</p>
          </div>
          {/* A new form whenever the list changes: a select keeps what it first showed. */}
          <form key={unlinked.people.map((p) => p.id + p.suggested).join()} action={connectStaffAction}>
            <ul className="divide-y divide-rule">
              {unlinked.people.map((person) => (
                <li key={person.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                  <label htmlFor={`staff-${person.id}`} className="min-w-40 flex-1">
                    <span className="block font-medium">{person.fullName}</span>
                    <span className="block text-xs text-faint">
                      @{person.username}
                      {person.suggested && ` · ${t("connect.sameName")}`}
                    </span>
                  </label>
                  <select id={`staff-${person.id}`} name={`staff:${person.id}`} defaultValue={person.suggested} className={`${inputClass} min-h-11 max-w-xs min-w-52 flex-1`}>
                    <option value="">{t("connect.later")}</option>
                    {mayAdd && <option value="new">{t("connect.addNew")}</option>}
                    {unlinked.choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </li>
              ))}
            </ul>
            <div className="border-t border-rule px-5 py-3">
              <button className={`${buttonPrimary} min-h-11`}>{t("connect.save")}</button>
            </div>
          </form>
        </Card>
      )}

      {clinics.length === 0 ? (
        <EmptyState title={t("noClinics")} body={t("noClinicsBody")} />
      ) : (
        <>
          {people.length > 6 && (
            <form action="/clinic/attendance/places" className="mb-5" role="search">
              {showArchived && <input type="hidden" name="archived" value="1" />}
              <input type="search" name="q" defaultValue={q} placeholder={t("people.search")} aria-label={t("people.search")} className={inputClass} />
            </form>
          )}

          <div className="flex flex-col gap-5">
            {clinics.map((clinic) => {
              const staff = inClinic(clinic.id);
              if (needle && staff.length === 0) return null;
              const hours = weekSummary(clinic.week, dayName);
              return (
                <div key={clinic.id} id={`clinic-${clinic.id}`} className="scroll-mt-6">
                <Card className="overflow-hidden">
                  <div className="flex flex-wrap items-start gap-3 border-b border-rule px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                        <Link href={`/clinic/attendance/places/${clinic.id}`} className="hover:text-accent">
                          {clinic.name}
                        </Link>
                        {clinic.archivedAt && <Chip>{t("clinics.archived")}</Chip>}
                      </h2>
                      <p className="mt-0.5 text-sm text-muted">
                        {hours.length > 0 ? hours.join(" · ") : t("clinics.noHours")}
                      </p>
                      <p className="mt-0.5 text-xs text-faint">
                        {t("clinics.people", { count: clinic.people })} · {t("clinics.radiusShort", { m: clinic.radiusM })}
                      </p>
                    </div>
                    <Link
                      href={`/clinic/attendance/places/${clinic.id}`}
                      className="inline-flex min-h-11 items-center rounded-full px-3 text-sm text-muted hover:text-accent"
                    >
                      {canManage ? t("clinics.settings") : t("clinics.details")} ›
                    </Link>
                  </div>
                  {staff.length > 0 && (
                    <ul className="divide-y divide-rule">
                      {staff.map((person) => (
                        <PersonRow key={person.id} person={person} offList={offList.has(person.id)} t={t} />
                      ))}
                    </ul>
                  )}
                  {staff.length === 0 && !needle && (
                    <p className="px-5 py-4 text-sm text-muted">{t("clinics.nobodyYet")}</p>
                  )}
                  {canManage && !clinic.archivedAt && (
                    <div className="border-t border-rule px-5 py-3">
                      <Link
                        href={`/clinic/attendance/people/new?clinic=${clinic.id}`}
                        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-accent"
                      >
                        + {t("clinics.addPerson", { clinic: clinic.name })}
                      </Link>
                    </div>
                  )}
                </Card>
                </div>
              );
            })}

            {unassigned.length > 0 && (
              <Card className="overflow-hidden border-dashed">
                <div className="border-b border-rule px-5 py-4">
                  <h2 className="text-lg font-semibold">{t("people.noClinic")}</h2>
                  <p className="mt-0.5 text-sm text-muted">{t("clinics.unassignedHelp")}</p>
                </div>
                <ul className="divide-y divide-rule">
                  {unassigned.map((person) => (
                    <PersonRow key={person.id} person={person} offList={offList.has(person.id)} t={t} />
                  ))}
                </ul>
              </Card>
            )}

            {needle && shown.length === 0 && (
              <p className="rounded-2xl border border-dashed border-rule px-5 py-8 text-center text-sm text-muted">{t("people.noMatch")}</p>
            )}
          </div>
        </>
      )}

      <section id="invite" className="mt-8 scroll-mt-6 rounded-2xl border border-accent/30 bg-accent-soft/50 p-5">
        <h2 className="font-semibold">{t("people.installTitle")}</h2>
        <p className="mt-1 mb-3 text-sm text-muted">{t("people.installHelp")}</p>
        <CopyField value={installLink} copyLabel={t("people.copy")} copiedLabel={t("people.copied")} />
      </section>

      <p className="mt-6 text-sm">
        <Link href={showArchived ? "/clinic/attendance/places" : "/clinic/attendance/places?archived=1"} className="text-accent underline underline-offset-2">
          {showArchived ? t("clinics.hideArchived") : t("clinics.showArchived")}
        </Link>
      </p>
      </div>
    </>
  );
}

function PersonRow({ person, offList, t }: { person: Person; offList: boolean; t: Awaited<ReturnType<typeof getTranslations<"attendance">>> }) {
  return (
    <li>
      <Link href={`/clinic/attendance/people/${person.id}`} className="flex min-h-16 items-center gap-3 px-5 py-3 hover:bg-surface-2/60">
        <Avatar name={person.fullName} muted={person.status === "suspended"} />
        <div className="min-w-0 flex-1">
          <p className={`truncate font-medium ${person.status === "suspended" ? "text-muted" : ""}`}>{person.fullName}</p>
          <p className="truncate text-xs text-faint">
            @{person.username}
            {person.phone && ` · ${person.phone}`}
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          {person.status === "suspended" ? (
            <Chip>{t("suspended")}</Chip>
          ) : person.waiting > 0 ? (
            <Chip tone="warning">{t("phoneWaiting")}</Chip>
          ) : !person.phone ? (
            <Chip>{t("noPhone")}</Chip>
          ) : null}
          {offList && <Chip tone="warning">{t("connect.chip")}</Chip>}
          {person.mustChangePassword && <Chip>{t("people.mustChangeChip")}</Chip>}
        </div>
        <span aria-hidden className="text-faint">
          ›
        </span>
      </Link>
    </li>
  );
}
