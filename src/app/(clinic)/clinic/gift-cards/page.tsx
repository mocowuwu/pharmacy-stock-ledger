import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { inputClass } from "@/components/ui";
import { can } from "@/lib/auth/permissions";
import { listGiftCards } from "@/lib/dal/clinic/checkout";
import { requirePermission } from "@/lib/dal/session";
import { formatDate, formatExpiry } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { outline, Panel, TitleBar } from "../../_ui/parts";
import { CardSwitch, RegisterCard } from "./GiftCardForms";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.giftCards") };
}

export default async function GiftCardsPage({ searchParams }: PageProps<"/clinic/gift-cards">) {
  const session = await requirePermission("clinic.checkout");
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.slice(0, 40) : "";
  const cards = await listGiftCards(query);
  const manage = can(session.grant, "clinic.balance");
  return (
    <>
      <TitleBar title={t("clinic.nav.giftCards")} actions={manage ? <RegisterCard /> : undefined} />
      <div className="mx-auto w-full max-w-4xl p-3 sm:p-5">
        <form className="mb-3 flex gap-2.5"><input type="search" name="q" defaultValue={query} placeholder={t("clinic.giftCard.search")} aria-label={t("clinic.giftCard.search")} className={inputClass} /><button className={outline}>{t("common.search")}</button></form>
        <p className="mb-3 text-sm text-muted">{t("clinic.giftCard.intro")}</p>
        <Panel>
          <ul className="divide-y divide-rule">
            {cards.map((c) => (
              <li key={c.id} className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm ${c.disabledAt ? "text-faint" : ""}`}>
                <span className="min-w-0">
                  <span className="font-mono font-semibold tracking-wide">{c.code}</span>
                  <span className="tabular block text-muted">
                    {[formatDate(c.createdAt, locale), c.expiresOn ? t("clinic.giftCard.until", { date: formatExpiry(c.expiresOn, locale) }) : null, c.comment, c.disabledAt ? t("clinic.giftCard.off") : null].filter(Boolean).join(" · ")}
                    {c.ticketId && <Link href={`/clinic/tickets/${c.ticketId}`} className="ml-2 text-accent hover:underline">{t("clinic.receipt.title")}</Link>}
                  </span>
                </span>
                <span className="flex items-center gap-2"><span className="tabular font-semibold">{formatMoney(c.balance)}</span>{manage && <CardSwitch id={c.id} disabled={c.disabledAt != null} />}</span>
              </li>
            ))}
            {cards.length === 0 && <li className="p-6 text-center text-muted">{t("clinic.giftCard.none")}</li>}
          </ul>
        </Panel>
      </div>
    </>
  );
}
