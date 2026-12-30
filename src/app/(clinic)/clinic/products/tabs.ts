import { can, type Grant } from "@/lib/auth/permissions";

/** Products, what to order, the orders themselves and the labels: one place in the menu, five tabs. */
export function productTabs(t: (key: string) => string, grant: Grant, at: "list" | "items" | "open" | "complete" | "labels") {
  return [
    ...(can(grant, "items.view") ? [{ href: "/clinic/products", label: t("clinic.nav.products"), current: at === "list" }] : []),
    ...(can(grant, "clinic.manage")
      ? [
          { href: "/clinic/orders", label: t("clinic.order.tab.items"), current: at === "items" },
          { href: "/clinic/orders?show=open", label: t("clinic.order.tab.open"), current: at === "open" },
          { href: "/clinic/orders?show=complete", label: t("clinic.order.tab.complete"), current: at === "complete" },
          { href: "/clinic/orders/labels", label: t("clinic.label.title"), current: at === "labels" },
        ]
      : []),
  ];
}
