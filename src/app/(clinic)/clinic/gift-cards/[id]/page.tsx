import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { giftCardState } from "@/lib/dal/clinic/checkout";
import { readClinicOptions, readGiftCard } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Records } from "../../../_ui/lists";
import { Panel, RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { GiftCardForm } from "./GiftCardForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.giftCards") };
}

/** One card: what is on it, until when, and everything that ever went on or off it. `new` brings in an older card. */
export default async function GiftCardPage({ params }: PageProps<"/clinic/gift-cards/[id]">) {
  const { id } = await params;
  const fresh = id === "new";
  const session = await requirePermission(fresh ? "clinic.balance" : "clinic.checkout");
  const [t, locale, options, card] = await Promise.all([getTranslations(), getLocale() as Promise<"id" | "en">, readClinicOptions(), fresh ? null : readGiftCard(id).catch(() => null)]);
  if (!fresh && !card) notFound();
  // Newest first, each with what was left once it had happened.
  const entries = (card?.entries ?? []).map((e, i, all) => ({ ...e, left: all.slice(i).reduce((sum, x) => sum + x.delta, 0) }));
  return (
    <>
      <RecordBar over={fresh ? undefined : t(can(session.grant, "clinic.balance") ? "clinic.giftCard.edit" : "clinic.giftCard.view")} title={fresh ? t("clinic.giftCard.register") : card!.code} close="/clinic/gift-cards" />
      <div className={column}>
        <GiftCardForm
          card={card && { id: card.id, balance: card.balance, expiresOn: card.expiresOn, comment: card.comment, off: card.disabledAt != null, state: giftCardState(card) }}
          mayEdit={can(session.grant, "clinic.balance")} amounts={options.giftCards.quickAmounts}
        >
          {card && (
            <Panel title={t("clinic.profile.history")}>
              <Records
                columns={[{ label: t("clinic.giftCard.dateUsed") }, { label: t("clinic.giftCard.ticket") }, { label: t("clinic.giftCard.action") }, { label: t("clinic.checkout.amount"), end: true }, { label: t("clinic.giftCard.ending"), end: true }, { label: t("clinic.giftCard.clientName") }]}
                rows={entries.map((e) => ({
                  key: e.id, href: e.ticketId ? `/clinic/tickets/${e.ticketId}` : undefined,
                  cells: [
                    <span key="d" className="tabular">{formatDateTime(e.createdAt, locale)}</span>, e.ticket ? <span key="t" className="tabular">{e.ticket}</span> : "",
                    e.ticketId ? t(e.delta < 0 ? "clinic.giftCard.redeemed" : "clinic.giftCard.sold") : (e.comment ?? t("clinic.giftCard.changed")),
                    <span key="a" className="tabular">{e.delta < 0 ? "−" : ""}{formatMoney(Math.abs(e.delta))}</span>, <span key="l" className="tabular">{formatMoney(e.left)}</span>, e.clientName ?? "",
                  ],
                }))}
                empty={t("clinic.giftCard.never")}
              />
            </Panel>
          )}
        </GiftCardForm>
      </div>
    </>
  );
}
