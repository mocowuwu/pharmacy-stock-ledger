import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listReviews, reviewChoices } from "@/lib/dal/clinic/messages";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { PRESETS, resolveRange } from "@/lib/reports/catalogue";
import { Icon } from "../../_ui/icons";
import { FilterSelect, RangeFilter } from "../../_ui/lists";
import { Panel, TitleBar } from "../../_ui/parts";
import { column, plain } from "../../_ui/styles";
import { AddReview, ReplyForm, ShowReview } from "./ReviewForms";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.reviews") };
}
const STARS = [5, 4, 3, 2, 1];

export default async function ReviewsPage({ searchParams }: PageProps<"/clinic/reviews">) {
  const session = await requirePermission("clinic.marketing");
  await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" && query[key] ? (query[key] as string) : undefined);
  const id = (key: string) => (isUuid(text(key) ?? "") ? text(key)! : null);
  const range = resolveRange({ preset: text("preset") ?? "90d", from: text("from"), to: text("to") });
  const [rows, choices] = await Promise.all([
    listReviews({
      from: range.from, to: range.to, stars: STARS.find((n) => String(n) === text("stars")) ?? null, employeeId: id("employee"), categoryId: id("category"),
      source: text("source") === "link" ? "link" : text("source") === "staff" ? "staff" : null,
    }),
    reviewChoices(),
  ]);
  const average = rows.length ? rows.reduce((s, r) => s + r.stars, 0) / rows.length : 0;
  const count = (n: number) => rows.filter((r) => r.stars === n).length;
  const any = (label: string, options: Array<{ value: string; label: string }>) => [{ value: "", label }, ...options];
  return (
    <>
      <TitleBar title={t("clinic.nav.reviews")} actions={can(session.grant, "clinic.manage") && <Link prefetch={false} className={plain} href="/clinic/settings/reviews">{t("clinic.nav.settings")}</Link>}>
        <AddReview />
        <RangeFilter {...range} options={PRESETS.map((p) => ({ value: p, label: t(`reports.preset.${p}`) }))} />
        <FilterSelect name="stars" label={t("clinic.review.anyStars")} options={any(t("clinic.review.anyStars"), STARS.map((n) => ({ value: String(n), label: t("clinic.review.stars", { n }) })))} />
        <FilterSelect name="employee" label={t("clinic.review.anyEmployee")} options={any(t("clinic.review.anyEmployee"), choices.employees.map((e) => ({ value: e.id, label: e.name })))} />
        <FilterSelect name="category" label={t("clinic.review.anyCategory")} options={any(t("clinic.review.anyCategory"), choices.categories.map((c) => ({ value: c.id, label: c.name })))} />
        <FilterSelect name="source" label={t("clinic.review.anySource")} options={any(t("clinic.review.anySource"), (["link", "staff"] as const).map((s) => ({ value: s, label: t(`clinic.review.source.${s}`) })))} />
      </TitleBar>
      <div className={column}>
        {rows.length > 0 && (
          <Panel>
            <div className="flex flex-wrap items-center gap-x-10 gap-y-4 px-5 py-4">
              <div><p className="flex items-center gap-3"><span className="tabular text-4xl">{average.toFixed(1)}</span><Stars n={Math.round(average)} label={t("clinic.review.average", { n: average.toFixed(1) })} /></p><p className="mt-1 text-sm text-muted">{t("clinic.review.outOf", { n: rows.length })}</p></div>
              <ul className="min-w-56 flex-1 text-sm">
                {STARS.map((n) => (
                  <li key={n} className="flex items-center gap-2.5"><span className="tabular w-3 text-right">{n}</span><span className="h-2 flex-1 overflow-hidden rounded-full bg-fill"><span className="block h-full rounded-full bg-accent" style={{ width: `${(count(n) / rows.length) * 100}%` }} /></span><span className="tabular w-8 text-right text-muted">{count(n)}</span></li>
                ))}
              </ul>
            </div>
          </Panel>
        )}
        {rows.map((r) => (
          <Panel key={r.id}>
            <div className="flex flex-col gap-2 px-5 py-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="flex flex-wrap items-center gap-x-3"><Link prefetch={false} href={`/clinic/clients/${r.clientId}`} className="text-base text-accent hover:underline">{r.client}</Link><Stars n={r.stars} label={t("clinic.review.stars", { n: r.stars })} /></span>
                <span className="tabular text-xs text-muted">{formatDate(r.createdAt, locale)}</span>
              </div>
              {r.comment && <p className="whitespace-pre-wrap">{r.comment}</p>}
              <p className="text-xs text-muted">
                {[r.services && (r.ticketId ? <Link prefetch={false} key="v" className="text-accent hover:underline" href={`/clinic/tickets/${r.ticketId}`}>{r.services}</Link> : r.services), r.employees, r.staff && t("clinic.review.wroteDown", { name: r.staff }), r.wentPublic && t("clinic.review.wentPublic"), r.shown && t("clinic.review.onSite")]
                  .filter(Boolean).map((part, i) => <span key={i}>{i > 0 && " · "}{part}</span>)}
              </p>
              {r.reply && <p className="border-l-2 border-accent pl-3 whitespace-pre-wrap text-muted">{r.reply}</p>}
              {(r.mayShow || !r.reply) && <div className="flex flex-wrap gap-x-4 has-[textarea]:flex-col">{!r.reply && <ReplyForm reviewId={r.id} mailed={choices.mail && Boolean(r.email)} />}{r.mayShow && <ShowReview reviewId={r.id} shown={r.shown} />}</div>}
            </div>
          </Panel>
        ))}
        {rows.length === 0 && <p className="py-10 text-center text-sm text-muted italic">{t("clinic.review.none")}</p>}
      </div>
    </>
  );
}

function Stars({ n, label }: { n: number; label: string }) {
  return (
    <span role="img" aria-label={label} className="flex">
      {[1, 2, 3, 4, 5].map((i) => <Icon key={i} name="star" size={18} className={i <= n ? "fill-accent text-accent" : "text-faint"} />)}
    </span>
  );
}
