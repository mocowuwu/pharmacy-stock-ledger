export function giftCardTabs(t: (key: string) => string, waiting: number, manage: boolean) {
  return [
    { href: "/clinic/gift-cards", label: t("clinic.giftCard.list") },
    { href: "/clinic/gift-cards/orders", label: t("clinic.gift.orders"), badge: waiting },
    ...(manage ? [{ href: "/clinic/gift-cards/options", label: t("clinic.giftCard.options") }] : []),
  ];
}
