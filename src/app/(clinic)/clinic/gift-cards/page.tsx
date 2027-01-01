import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { GIFT_CARD_STATES, listGiftCards } from "@/lib/dal/clinic/checkout";
import { waitingGiftOrders } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { formatDate, formatExpiry } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Icon } from "../../_ui/icons";
import { FilterSelect, Records, SearchBox } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { giftCardTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.giftCards") };
}

/** Cards with money on them first: the rest is one choice away. */
export default async function GiftCardsPage({ searchParams }: PageProps<"/clinic/gift-cards">) {
  const session = await requirePermission("clinic.checkout");
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const { q, show } = await searchParams;
  const query = typeof q === "string" ? q.slice(0, 40) : "";
  const state = show === "all" ? undefined : (GIFT_CARD_STATES.find((s) => s === show) ?? "outstanding");
  // Somebody holding a card asks about that card, whatever is left on it.
  const [cards, waiting] = await Promise.all([listGiftCards(query, query ? undefined : state), waitingGiftOrders()]);
  return (
    <>
      <TitleBar title={t("clinic.nav.giftCards")} tabs={giftCardTabs(t, waiting, can(session.grant, "clinic.manage"))}>
        {can(session.grant, "clinic.balance") && <Link href="/clinic/gift-cards/new" className={create}><Icon name="plus" size={18} /> {t("clinic.giftCard.register")}</Link>}
        <SearchBox placeholder={t("clinic.giftCard.search")} className="w-full sm:w-64" />
        <FilterSelect name="show" label={t("common.status")} usual="outstanding" options={[...GIFT_CARD_STATES.map((s) => ({ value: s as string, label: t(`clinic.giftCard.state.${s}`) })), { value: "all", label: t("clinic.giftCard.everyState") }]} />
      </TitleBar>
      <div className="sm:px-6">
        <Records find={false}
          columns={[{ label: t("clinic.giftCard.code") }, { label: t("clinic.giftCard.type") }, { label: t("clinic.giftCard.balance"), end: true }, { label: t("clinic.giftCard.expiration") }, { label: t("common.status") }, { label: t("clinic.giftCard.lastUsedOn") }, { label: t("clinic.giftCard.lastClient") }]}
          rows={cards.map((c) => ({
            key: c.id, href: `/clinic/gift-cards/${c.id}`, faint: c.state === "off",
            cells: [
              c.code, t(c.online ? "clinic.giftCard.digital" : "clinic.giftCard.physical"), <span key="b" className="tabular">{formatMoney(c.balance)}</span>,
              c.expiresOn ? <span key="e" className="tabular">{formatExpiry(c.expiresOn, locale)}</span> : t("clinic.giftCard.never"), t(`clinic.giftCard.state.${c.state}`),
              c.lastUsed ? <span key="l" className="tabular">{formatDate(c.lastUsed, locale)}</span> : "", c.lastClient ?? "",
            ],
          }))}
          empty={t(query || state !== "outstanding" ? "clinic.checkout.noMatch" : "clinic.giftCard.none")}
        />
      </div>
    </>
  );
}
