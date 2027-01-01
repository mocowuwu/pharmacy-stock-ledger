import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { formatClock } from "@/lib/attendance/schedule";
import { clinicPath } from "@/lib/branches/ids";
import { can } from "@/lib/auth/permissions";
import { videoServices, videoVisits } from "@/lib/dal/clinic/book";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { clinicLook } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { formatMoney } from "@/lib/format/money";
import { CopyLine } from "../../_ui/CopyLine";
import { Icon } from "../../_ui/icons";
import { Records } from "../../_ui/lists";
import { StatusTag, TitleBar } from "../../_ui/parts";
import { create, plain, primary } from "../../_ui/styles";
import { longDay } from "../../_ui/time";
import { groupBy } from "@/lib/format/group";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.consults") };
}

/** Consultations by video: who is next, with the button that starts the call, and the kinds there are. */
export default async function ConsultsPage({ searchParams }: PageProps<"/clinic/consults">) {
  const session = await requirePermission("clinic.view");
  const kinds = (await searchParams).show === "kinds";
  const [t, locale] = [await getTranslations(), await getLocale()];
  const manage = can(session.grant, "clinic.manage");
  return (
    <>
      <TitleBar
        title={t("clinic.nav.consults")}
        tabs={[{ href: "/clinic/consults", label: t("clinic.consult.visits"), current: !kinds }, { href: "/clinic/consults?show=kinds", label: t("clinic.consult.kinds"), current: kinds }]}
      >
        {kinds && manage && <Link prefetch={false} href="/clinic/services/new" className={create}><Icon name="plus" size={18} /> {t("clinic.service.new")}</Link>}
      </TitleBar>
      <div className="sm:px-6">
        {kinds ? <Kinds manage={manage} clinic={session.branch.id} /> : <Visits locale={locale} />}
        <p className="px-5 py-4 text-sm text-muted">{t(kinds ? "clinic.consult.noKinds" : "clinic.consult.notes")}</p>
      </div>
    </>
  );
}

async function Visits({ locale }: { locale: string }) {
  const [t, visits] = await Promise.all([getTranslations(), videoVisits()]);
  if (visits.length === 0) return <p className="px-5 py-10 text-center text-sm text-muted italic">{t("clinic.consult.none")}</p>;
  return [...groupBy(visits, (v) => v.day)].map(([day, rows]) => (
    <section key={day} className="pt-4">
      <h2 className="px-4 pb-1 text-[0.9375rem] text-accent sm:px-3"><Link prefetch={false} href={`/clinic?day=${day}`} className="hover:underline">{longDay(day, locale)}</Link></h2>
      <Records
        columns={[{ label: t("clinic.client.one") }, { label: t("clinic.book.at") }, { label: t("clinic.nav.services") }, { label: t("clinic.book.with") }, { label: t("common.status") }, { label: "", end: true }]}
        empty=""
        rows={rows.map((v) => ({
          key: v.id, href: `/clinic?ticket=${v.id}`,
          cells: [
            v.client ?? t("clinic.book.walkIn"), <span key="t" className="tabular">{formatClock(v.minute)}</span>, v.lines, v.employees, <StatusTag key="s" status={v.status} />,
            v.status !== "requested" && <a key="c" href={v.url!} target="_blank" rel="noreferrer" className={primary}><Icon name="video" size={18} /> {t("clinic.ticket.startCall")}</a>,
          ],
        }))}
      />
    </section>
  ));
}

async function Kinds({ manage, clinic }: { manage: boolean; clinic: string }) {
  const [t, kinds, { site }, { own }] = await Promise.all([getTranslations(), videoServices(), readClinicOptions(), clinicLook(clinic)]);
  return (
    <Records
      columns={[{ label: t("common.name") }, { label: t("clinic.service.length") }, { label: t("common.price") }, { label: t("clinic.consult.link") }]}
      rows={kinds.map((k) => ({
        key: k.id, href: manage ? `/clinic/services/${k.id}` : undefined,
        cells: [
          k.name, t("clinic.minutes", { n: k.minutes }), <span key="p" className="tabular">{formatMoney(k.price)}</span>,
          k.online && site.address ? <span key="l" className="block w-full sm:w-96"><CopyLine label={t("clinic.consult.link")} value={`${site.address}${clinicPath(`/book?service=${k.id}`, own)}`} /></span>
            : !k.online && manage ? <Link prefetch={false} key="o" href={`/clinic/services/${k.id}`} className={`${plain} -ml-2`}>{t("clinic.consult.offer")}</Link> : "",
        ],
      }))}
      empty={t("clinic.consult.noneYet")}
    />
  );
}
