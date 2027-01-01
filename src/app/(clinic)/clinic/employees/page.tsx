import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { can, canAny } from "@/lib/auth/permissions";
import { listEmployees } from "@/lib/dal/clinic/catalogue";
import { listAccess } from "@/lib/dal/clinic/staff";
import { requireSession } from "@/lib/dal/session";
import { FilterSelect, Records, SearchBox } from "../../_ui/lists";
import { Avatar, Tag, TitleBar } from "../../_ui/parts";
import { AddEmployee } from "./AddEmployee";
import { staffTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.employees") };
}

export default async function EmployeesPage({ searchParams }: PageProps<"/clinic/employees">) {
  const session = await requireSession();
  if (!canAny(session.grant, ["clinic.manage", "users.manage"])) redirect("/");
  const { q, status, clinic } = await searchParams;
  const mayAccess = can(session.grant, "users.manage");
  const [t, { employees, candidates, clinics }, access] = await Promise.all([getTranslations(), listEmployees(), mayAccess ? listAccess() : null]);
  const text = String(q ?? "").trim().toLowerCase();
  const shown = employees.filter((e) => (status === "all" || e.active === (status !== "off")) && (!clinic || e.branchId === clinic) && `${e.name} ${e.title ?? ""} ${e.username}`.toLowerCase().includes(text));
  // An account with no place on the staff list is still somebody who signs in.
  const logins = !mayAccess || clinic || status === "off" ? [] : candidates.filter((c) => `${c.name} ${c.username}`.toLowerCase().includes(text));
  return (
    <>
      <TitleBar title={t("clinic.nav.employees")} tabs={staffTabs(t, { manage: can(session.grant, "clinic.manage"), access: mayAccess })}>
        <AddEmployee
          candidates={candidates}
          levels={access && [...access.levels.map((l) => ({ id: l.id, name: l.name })), ...access.starts.map((s) => ({ id: s.key, name: t(`clinic.level.start.${s.key}`) }))]}
        />
        <SearchBox placeholder={t("clinic.employee.search")} />
        <FilterSelect name="status" label={t("common.status")} usual="on" options={[{ value: "on", label: t("clinic.employee.current") }, { value: "off", label: t("clinic.employee.former") }, { value: "all", label: t("clinic.employee.everyone") }]} />
        {clinics.length > 0 && <FilterSelect name="clinic" label={t("clinic.branch.one")} options={[{ value: "", label: t("clinic.branch.all") }, ...clinics.map((c) => ({ value: c.id, label: c.name }))]} />}
      </TitleBar>
      <div className="sm:px-6">
        <Records find={false}
          columns={[
            { label: t("common.name") }, { label: t("clinic.employee.title") }, ...(clinics.length ? [{ label: t("clinic.branch.one") }] : []), { label: t("clinic.level.level") }, { label: t("clinic.employee.phone") }, { label: t("clinic.employee.email") }, { label: t("clinic.employee.onTheBook") },
          ]}
          rows={[...shown.map((e) => ({
            key: e.id, href: `/clinic/employees/${e.id}`, faint: !e.active, lead: <Avatar name={e.name} size="sm" />,
            cells: [
              e.name, [e.title, e.contractor ? t("clinic.employee.contractorTag") : null].filter(Boolean).join(" · "), ...(clinics.length ? [clinics.find((c) => c.id === e.branchId)?.name ?? ""] : []), e.isOwner ? t("users.owner") : e.level ?? t("clinic.level.customize"),
              e.phone ?? "", e.email ?? "", t(e.active && e.onBook ? "common.yes" : "common.no"),
            ],
          })), ...logins.map((c) => ({
            key: c.id, href: `/clinic/employees/${c.id}`, faint: false, lead: <Avatar name={c.name} size="sm" />,
            cells: [c.name, <Tag key="t">{t("clinic.employee.loginOnly")}</Tag>, ...(clinics.length ? [""] : []), c.level ?? t("clinic.level.customize"), "", "", t("common.no")],
          }))]}
          empty={text || status || clinic ? t("clinic.checkout.noMatch") : t("clinic.employee.none")}
        />
      </div>
    </>
  );
}
