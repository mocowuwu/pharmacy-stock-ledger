import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { canAny } from "@/lib/auth/permissions";
import { listTime } from "@/lib/dal/clinic/staff";
import { myClock } from "@/lib/dal/clock";
import { requireSession } from "@/lib/dal/session";
import { clockIn } from "@/lib/attendance/schedule";
import { getSettings } from "@/lib/dal/settings";
import { pharmacyTimezone, today } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { PRESETS, resolveRange } from "@/lib/reports/catalogue";
import { FilterSelect, RangeFilter } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { AddHours, ClockCard, Hours } from "./Clock";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.timeClock") };
}

export default async function TimePage({ searchParams }: PageProps<"/clinic/time">) {
  const session = await requireSession();
  const clock = await myClock(session);
  if (!clock && !canAny(session.grant, ["clinic.view", "clinic.manage"])) redirect("/");
  const t = await getTranslations();
  await getSettings();
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset"), from: text("from"), to: text("to") });
  const employee = isUuid(text("employee") ?? "") ? text("employee")! : "";
  const { rows, attended, people, mayEdit } = await listTime({ from: range.from, to: range.to, employeeId: employee || null });
  const zone = pharmacyTimezone();
  const at = (d: Date) => clockIn(d, zone);
  return (
    <>
      <TitleBar title={t("clinic.nav.timeClock")}>
        {mayEdit && <AddHours people={people} employee={employee} today={today()} />}
        <RangeFilter {...range} options={PRESETS.map((p) => ({ value: p, label: t(`reports.preset.${p}`) }))} />
        {mayEdit && <FilterSelect name="employee" label={t("clinic.report.col.employee")} options={[{ value: "", label: t("clinic.tips.everybody") }, ...people.map((p) => ({ value: p.id, label: p.name }))]} />}
      </TitleBar>
      {clock?.button && <ClockCard since={clock.since} sinceText={clock.since ? at(clock.since) : null} />}
      <div className="sm:px-6">
        <Hours
          people={people} mayEdit={mayEdit} today={today()}
          rows={[
            ...attended.map((a) => ({ id: `attendance:${a.userId}:${a.day}`, userId: a.userId, name: a.name, day: a.day, in: "", out: "", minutes: a.minutes, comment: null, by: null, source: "attendance" as const })),
            ...rows.map((r) => {
              // On a day attendance is paid for, what was punched by hand is shown but not added up.
              const replaced = attended.some((a) => a.userId === r.userId && a.day === r.day);
              return { id: r.id, userId: r.userId, name: r.name, day: r.day, in: at(r.inAt), out: r.outAt ? at(r.outAt) : null, minutes: r.minutes, comment: r.comment, by: r.fixed ? r.by : null, source: replaced ? ("replaced" as const) : undefined };
            }),
          ].sort((a, b) => b.day.localeCompare(a.day))}
        />
      </div>
    </>
  );
}
