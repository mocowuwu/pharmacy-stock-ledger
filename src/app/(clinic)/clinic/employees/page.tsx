import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { formatClock } from "@/lib/attendance/schedule";
import { can } from "@/lib/auth/permissions";
import { listEmployees } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { Avatar, Panel, plain, TitleBar } from "../../_ui/parts";
import { weekdayName } from "../../_ui/time";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.employees") };
}

export default async function EmployeesPage() {
  const session = await requirePermission("clinic.manage");
  const t = await getTranslations();
  const locale = await getLocale();
  const { employees, candidates } = await listEmployees();
  return (
    <>
      <TitleBar title={t("clinic.nav.employees")} />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-3 sm:p-5">
        <Panel>
          <ul className="divide-y divide-rule">
            {employees.map((e) => (
              <li key={e.id}>
                <Link href={`/clinic/employees/${e.id}`} className={`flex flex-wrap items-center gap-3 px-4 py-3 text-sm hover:bg-accent-soft ${e.active ? "" : "opacity-60"}`}>
                  <Avatar name={e.name} />
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="block font-semibold">{e.name}</span>
                    <span className="block text-muted">{[e.title, `@${e.username}`, e.active ? null : t("clinic.employee.off")].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="grid grid-cols-7 gap-1 text-center text-xs">
                    {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                      const shift = e.week.find((w) => w.weekday === d);
                      return (
                        <span key={d} className={`tabular min-w-11 rounded px-1 py-0.5 ${shift ? "bg-accent-soft" : "text-faint"}`}>
                          <span className="block font-semibold">{weekdayName(d, locale)}</span>
                          {shift ? <><span className="block">{formatClock(shift.startMinute)}</span><span className="block">{formatClock(shift.endMinute)}</span></> : <span className="block">–</span>}
                        </span>
                      );
                    })}
                  </span>
                </Link>
              </li>
            ))}
            {employees.length === 0 && <li className="p-8 text-center text-muted">{t("clinic.employee.none")}</li>}
          </ul>
        </Panel>
        <Panel title={t("clinic.employee.candidates")}>
          <p className="px-4 pt-3 text-sm text-muted">
            {t("clinic.employee.candidatesHint")}{" "}
            {can(session.grant, "users.manage") && <Link href="/users" className="font-medium text-accent hover:underline">{t("clinic.employee.toUsers")}</Link>}
          </p>
          <ul className="divide-y divide-rule">
            {candidates.map((c) => (
              <li key={c.id} className="flex min-h-14 items-center justify-between gap-2 px-4 text-sm">
                <span>{c.name} <span className="text-muted">@{c.username}</span></span>
                <Link href={`/clinic/employees/${c.id}`} className={plain}>{t("clinic.employee.add")}</Link>
              </li>
            ))}
            {candidates.length === 0 && <li className="p-6 text-center text-muted">{t("clinic.employee.allAdded")}</li>}
          </ul>
        </Panel>
      </div>
    </>
  );
}
