import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { formatClock } from "@/lib/attendance/schedule";
import { listPromotions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { formatExpiry } from "@/lib/format/date";
import { formatMoney, formatRateBps } from "@/lib/format/money";
import { Icon } from "../../_ui/icons";
import { FilterSelect, Records, SearchBox } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { PromotionSwitch } from "./PromotionSwitch";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.promotions") };
}

export default async function PromotionsPage({ searchParams }: PageProps<"/clinic/promotions">) {
  await requirePermission("clinic.manage");
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const { show, q } = await searchParams;
  const inactive = show === "inactive";
  const text = (typeof q === "string" ? q : "").trim().toLowerCase();
  const list = (await listPromotions({ inactive })).filter(({ promotion }) => promotion.name.toLowerCase().includes(text));
  return (
    <>
      <TitleBar title={t("clinic.nav.promotions")}>
        <Link className={create} href="/clinic/promotions/new"><Icon name="plus" size={18} /> {t("clinic.promotion.new")}</Link>
        <SearchBox placeholder={t("clinic.promotion.search")} className="w-full sm:w-64" />
        <FilterSelect name="show" label={t("common.status")} options={[{ value: "", label: t("clinic.promotion.running") }, { value: "inactive", label: t("clinic.promotion.stopped") }]} />
      </TitleBar>
      <div className="sm:px-6">
        <Records find={false}
          columns={[{ label: t("common.name") }, { label: t("clinic.promotion.offer") }, { label: t("clinic.promotion.dates") }, { label: t("clinic.promotion.limits") }, { label: t("clinic.promotion.timesUsed"), end: true }, { label: "", end: true }]}
          rows={list.map(({ promotion: p, used }) => ({
            key: p.id, href: `/clinic/promotions/${p.id}`,
            cells: [
              p.name, t(`clinic.promotion.offers.${p.scope}`, { value: p.percent ? formatRateBps(p.value) : formatMoney(p.value) }),
              [
                p.startsOn || p.endsOn ? [p.startsOn, p.endsOn].map((d) => (d ? formatExpiry(d, locale) : "…")).join(" – ") : null,
                p.fromMinute != null && p.toMinute != null ? `${formatClock(p.fromMinute)}–${formatClock(p.toMinute)}` : null,
              ].filter(Boolean).join(", ") || t("clinic.promotion.always"),
              [
                p.serviceIds.length + p.itemIds.length + p.packageIds.length > 0 ? t("clinic.promotion.limitItems") : null, p.categories.join(", ") || null,
                p.employeeIds.length > 0 ? t("clinic.promotion.limitStaff") : null, p.combinable ? null : t("clinic.promotion.alone"),
              ].filter(Boolean).join(" · "),
              <span key="u" className="tabular">{used}</span>, <PromotionSwitch key="s" id={p.id} active={p.active} name={p.name} />,
            ],
          }))}
          empty={t(text ? "clinic.checkout.noMatch" : inactive ? "clinic.promotion.noneInactive" : "clinic.promotion.none")}
        />
      </div>
    </>
  );
}
