import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listMemberships } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { formatExpiry } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Icon } from "../../_ui/icons";
import { FilterSelect, Records, SearchBox } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { membershipTabs, StateTag } from "./parts";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.memberships") };
}

/** Who has a membership. Selling one is a ticket like any other sale, so the button goes there. */
export default async function MembershipsPage({ searchParams }: PageProps<"/clinic/memberships">) {
  const session = await requirePermission("clinic.checkout");
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const { show, q } = await searchParams;
  const ended = show === "ended";
  const words = (typeof q === "string" ? q.slice(0, 80) : "").toLowerCase().split(/\s+/u).filter(Boolean);
  const list = (await listMemberships({ ended })).filter((m) => words.every((w) => `${m.clientName} ${m.name} ${m.phone ?? ""}`.toLowerCase().includes(w)));
  return (
    <>
      <TitleBar title={t("clinic.nav.memberships")} tabs={membershipTabs(t, can(session.grant, "clinic.manage"))}>
        <Link href="/clinic/checkout?new=1" className={create}><Icon name="plus" size={18} /> {t("clinic.membership.sell")}</Link>
        <SearchBox placeholder={t("clinic.membership.search")} className="w-full sm:w-64" />
        <FilterSelect name="show" label={t("common.status")} options={[{ value: "", label: t("clinic.membership.running") }, { value: "ended", label: t("clinic.membership.state.ended") }]} />
      </TitleBar>
      <div className="sm:px-6">
        <Records find={false}
          columns={[{ label: t("clinic.giftCard.clientName") }, { label: t("clinic.membership.one") }, { label: t("common.price"), end: true }, { label: t("clinic.membership.bills") }, { label: t("clinic.membership.paidUntilLabel") }, { label: t("common.status") }]}
          rows={list.map((m) => ({
            key: m.id, href: `/clinic/memberships/${m.id}`,
            cells: [
              m.clientName, m.name, <span key="p" className="tabular">{formatMoney(m.price)}</span>, t("clinic.membership.every", { n: m.everyMonths }),
              m.paidUntil ? <span key="u" className="tabular">{formatExpiry(m.paidUntil, locale)}</span> : "", <StateTag key="s" state={m.state} label={t(`clinic.membership.state.${m.state}`)} />,
            ],
          }))}
          empty={t(words.length ? "clinic.checkout.noMatch" : ended ? "clinic.membership.noneEnded" : "clinic.membership.none")}
        />
      </div>
    </>
  );
}
