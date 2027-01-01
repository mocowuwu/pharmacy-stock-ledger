import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { listReferrals } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { formatDate } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { FilterSelect, Records } from "../../../_ui/lists";
import { TitleBar } from "../../../_ui/parts";
import { clientTabs } from "../tabs";
import { ThankButton } from "./ThankButton";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.referral.title") };
}

export default async function ReferralsPage({ searchParams }: PageProps<"/clinic/clients/referrals">) {
  await requirePermission("clinic.clients");
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const all = (await searchParams).show === "all";
  const rows = await listReferrals({ open: !all });
  return (
    <>
      <TitleBar title={t("clinic.nav.clients")} tabs={clientTabs(t)}>
        <FilterSelect name="show" label={t("common.status")} options={[{ value: "", label: t("clinic.referral.showOpen") }, { value: "all", label: t("clinic.referral.showAll") }]} />
        <span className="text-sm text-muted">{t("clinic.referral.intro")}</span>
      </TitleBar>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("clinic.client.one") }, { label: t("clinic.client.referredBy") }, { label: t("common.date") }, { label: t("clinic.profile.stat.spent"), end: true }, { label: "", end: true }]}
          empty={t("clinic.referral.none")}
          rows={rows.map((r) => ({
            key: r.id, href: `/clinic/clients/${r.id}`,
            cells: [
              r.name, <Link prefetch={false} key="r" href={`/clinic/clients/${r.referrerId}`} className="text-accent hover:underline">{r.referrer}</Link>,
              <span key="d" className="tabular">{formatDate(r.createdAt, locale)}</span>, <span key="s" className="tabular">{formatMoney(r.spent)}</span>,
              r.creditedAt ? <span key="t" className="text-muted">{t("clinic.referral.done", { date: formatDate(r.creditedAt, locale) })}</span> : <ThankButton key="t" clientId={r.id} />,
            ],
          }))}
        />
      </div>
    </>
  );
}
