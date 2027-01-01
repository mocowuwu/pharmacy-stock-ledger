import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { CAMPAIGN_STATUSES } from "@/lib/clinic/enums";
import { listCampaigns } from "@/lib/dal/clinic/messages";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime } from "@/lib/format/date";
import { Icon } from "../../_ui/icons";
import { FilterSelect, Records, SearchBox } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { CampaignTag } from "./CampaignTag";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.campaigns") };
}

export default async function CampaignsPage({ searchParams }: PageProps<"/clinic/campaigns">) {
  await requirePermission("clinic.marketing");
  await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const { q, status } = await searchParams;
  const text = (typeof q === "string" ? q : "").trim().toLowerCase();
  const all = await listCampaigns();
  const list = all.filter((c) => c.name.toLowerCase().includes(text) && (!status || c.status === status));
  return (
    <>
      <TitleBar title={t("clinic.nav.campaigns")}>
        <Link className={create} href="/clinic/campaigns/new"><Icon name="plus" size={18} /> {t("clinic.campaign.new")}</Link>
        <SearchBox placeholder={t("clinic.campaign.search")} className="w-full sm:w-64" />
        <FilterSelect name="status" label={t("common.status")} options={[{ value: "", label: t("clinic.list.allStatuses") }, ...CAMPAIGN_STATUSES.map((s) => ({ value: s, label: t(`clinic.campaign.status.${s}`) }))]} />
      </TitleBar>
      <div className="sm:px-6">
        <Records find={false}
          columns={[{ label: t("common.name") }, { label: t("clinic.campaign.kindLabel") }, { label: t("clinic.campaign.channel") }, { label: t("common.date") }, { label: t("clinic.campaign.messages") }, { label: t("clinic.campaign.madeBy") }, { label: t("common.status") }]}
          rows={list.map((c) => ({
            key: c.id, href: `/clinic/campaigns/${c.id}`,
            cells: [
              c.name, t(`clinic.campaign.kind.${c.kind}`), t(`clinic.channel.${c.channel}`), c.sendAt ? <span key="d" className="tabular">{formatDateTime(c.sendAt, locale)}</span> : "",
              c.sent + c.waiting + c.failed > 0 ? [t("clinic.campaign.sentCount", { n: c.sent }), c.waiting > 0 ? t("clinic.campaign.waitingCount", { n: c.waiting }) : null, c.failed > 0 ? t("clinic.campaign.failedCount", { n: c.failed }) : null].filter(Boolean).join(", ") : "",
              c.by, <CampaignTag key="s" status={c.status} />,
            ],
          }))}
          empty={t(all.length ? "clinic.checkout.noMatch" : "clinic.campaign.none")}
        />
        <p className="px-5 py-4 text-sm text-muted">{t("clinic.campaign.intro")}</p>
      </div>
    </>
  );
}
