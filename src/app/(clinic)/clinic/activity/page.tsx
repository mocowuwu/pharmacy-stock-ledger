import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { ACTIVITY_GROUP_KEYS, type ActivityRow } from "@/lib/clinic/activity";
import { clinicActivity } from "@/lib/dal/clinic/activity";
import { requirePermission } from "@/lib/dal/session";
import { daysBetween, formatDate, formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { PRESETS, resolveRange } from "@/lib/reports/catalogue";
import { FilterSelect, RangeFilter, Records } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { PrintIcon } from "../../_ui/PrintIcon";
import { outline } from "../../_ui/styles";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.activity") };
}

/** Everything done in the clinic, by whom and when. Read only: nothing on it can be changed or removed. */
export default async function ActivityPage({ searchParams }: PageProps<"/clinic/activity">) {
  const session = await requirePermission("audit.view");
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" && query[key] ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset") ?? "7d", from: text("from"), to: text("to") });
  const log = await clinicActivity({ from: range.from, to: range.to, days: daysBetween(range.from, range.to) + 1, user: text("user"), group: text("group"), before: text("before") });
  const last = log.rows.at(-1);
  const older = new URLSearchParams([
    ["from", range.from], ["to", range.to], ...(log.userId ? [["user", log.userId]] : []), ...(log.group ? [["group", log.group]] : []), ["before", last ? `${last.at.getTime()}_${last.id}` : ""],
  ]);
  const about = (r: ActivityRow) => {
    if (r.ticket) return { text: [r.ticket, r.client].filter(Boolean).join(" · "), href: `/clinic?ticket=${r.entityId}` };
    if (r.client) return { text: r.client, href: can(session.grant, "clinic.clients") ? `/clinic/clients/${r.clientId}` : null };
    return { text: r.employee, href: null };
  };
  /** Nobody is signed in on the public pages, so those entries name the page. */
  const who = (r: ActivityRow) => {
    const page = `clinic.activity.from.${(r.label ?? "").replaceAll(" ", "_")}`;
    return r.by ?? (t.has(page) ? t(page) : r.label);
  };
  const facts = (r: ActivityRow) => {
    const { name, section, day, reason, amount, count } = r.detail;
    return [
      name === r.ticket || name === r.employee ? null : name, section && t.has(`clinic.activity.section.${section}`) ? t(`clinic.activity.section.${section}`) : null,
      day && formatDate(day, locale), amount != null && amount !== 0 ? (amount < 0 ? `−${formatMoney(-amount)}` : formatMoney(amount)) : null, count != null && count > 1 ? `× ${count}` : null, reason,
    ].filter(Boolean).join(" · ");
  };
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <TitleBar title={t("clinic.nav.activity")} actions={<PrintIcon />}>
        <RangeFilter {...range} options={PRESETS.map((p) => ({ value: p, label: t(`reports.preset.${p}`) }))} />
        <FilterSelect name="user" label={t("clinic.activity.who")} options={[{ value: "", label: t("clinic.activity.anyone") }, ...log.people.map((p) => ({ value: p.id, label: p.name }))]} />
        <FilterSelect name="group" label={t("clinic.activity.what")} options={[{ value: "", label: t("clinic.activity.anything") }, ...ACTIVITY_GROUP_KEYS.map((g) => ({ value: g, label: t(`clinic.activity.group.${g}`) }))]} />
      </TitleBar>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("clinic.activity.what") }, { label: t("clinic.activity.about") }, { label: t("clinic.activity.details") }, { label: t("clinic.activity.who") }, { label: t("clinic.activity.when") }]}
          rows={log.rows.map((r) => {
            const on = about(r);
            const key = `clinic.activity.action.${r.action}`;
            return {
              key: r.id, href: on.href ?? undefined,
              cells: [t.has(key) ? t(key) : r.action, on.text, <span key="f" className="break-words">{facts(r)}</span>, who(r), <span key="w" className="tabular">{formatDateTime(r.at, locale)}</span>],
            };
          })}
          empty={t("clinic.activity.none")}
        />
        {log.more && <p className="p-4 text-center print:hidden"><Link href={`/clinic/activity?${older}`} className={outline}>{t("clinic.activity.older")}</Link></p>}
      </div>
    </>
  );
}
