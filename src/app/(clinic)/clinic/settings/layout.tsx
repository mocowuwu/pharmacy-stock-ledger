import { getTranslations } from "next-intl/server";
import { signOut } from "@/app/actions";
import { can, canAny } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/dal/session";
import { TitleBar } from "../../_ui/parts";
import { SideMenu, type MenuGroup } from "../../_ui/SideMenu";
import { column } from "../../_ui/styles";

const at = "/clinic/settings";
/** Each group and what is in it, by the last part of the address. */
const MENU = {
  management: ["", "/look", "/lists", "/taxes", "/receipts", "/loyalty", "/locations", "/menu"],
  messaging: ["/company", "/messages", "/reviews"],
  payments: ["/payments", "/tickets"],
  addOns: ["/website", "/gift-cards", "/kiosk", "/import"],
} as const;

/** Settings: a menu down the left, and one subject at a time beside it. */
export default async function SettingsLayout({ children }: LayoutProps<"/clinic/settings">) {
  const session = await requirePermission("clinic.manage");
  const t = await getTranslations();
  const groups: MenuGroup[] = Object.entries(MENU).map(([key, items]) => ({
    key, label: t(`clinic.settings.group.${key}`),
    items: items.map((path) => ({ href: at + path, label: t(`clinic.settings.item.${path.slice(1).replace("-", "") || "book"}`) })),
  }));
  groups.find((g) => g.key === "messaging")!.items.push({ href: "/clinic/messages", label: t("clinic.settings.item.log") });
  groups.find((g) => g.key === "addOns")!.items.unshift({ href: "/clinic/online", label: t("clinic.nav.onlineBooking") });
  // The pharmacy's own setup, for whoever may change it there.
  const setup = [
    ...(can(session.grant, "settings.manage") ? ["pharmacy", "ppn", "mail"] : []), ...(can(session.grant, "users.manage") ? ["phones"] : []), ...(session.user.isOwner ? ["sample"] : []),
  ].map((key) => ({ href: `${at}/${key}`, label: t(`clinic.settings.item.${key}`) }));
  if (canAny(session.grant, ["attendance.view", "attendance.manage", "attendance.approve"])) setup.push({ href: "/attendance", label: t("clinic.settings.item.attendance") });
  if (setup.length > 0) groups.push({ key: "system", label: t("clinic.settings.group.system"), items: setup });
  groups.push({ key: "support", label: t("clinic.settings.group.support"), items: [{ href: "/tutorials", label: t("clinic.nav.guides") }] });
  return (
    <>
      <TitleBar title={t("clinic.nav.settings")} />
      <div className="flex flex-1 flex-col md:flex-row">
        <SideMenu label={t("clinic.nav.settings")} groups={groups} signOut={signOut} />
        <div className="min-w-0 flex-1"><div className={`${column} md:mx-0 md:px-8 print:max-w-none`}>{children}</div></div>
      </div>
    </>
  );
}
