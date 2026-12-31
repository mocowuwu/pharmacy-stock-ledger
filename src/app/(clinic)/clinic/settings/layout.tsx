import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { signOut } from "@/app/actions";
import { canAny } from "@/lib/auth/permissions";
import { requireSession } from "@/lib/dal/session";
import { myMenu } from "../../_ui/my-menu";
import { TitleBar } from "../../_ui/parts";
import { SETTINGS_PERMISSIONS, settingsMenu } from "../../_ui/settings-menu";
import { SideMenu, type MenuGroup } from "../../_ui/SideMenu";
import { column } from "../../_ui/styles";

/** Settings: a menu down the left, and one subject at a time beside it. */
export default async function SettingsLayout({ children }: LayoutProps<"/clinic/settings">) {
  const session = await requireSession();
  if (!canAny(session.grant, SETTINGS_PERMISSIONS)) redirect("/");
  const [t, { flags }] = [await getTranslations(), await myMenu(session)];
  const groups: MenuGroup[] = settingsMenu(session.grant, flags).map((g) => ({
    key: g.key, label: t(`clinic.settings.group.${g.key}`), items: g.items.map((i) => ({ href: i.href, label: t(i.label) })),
  }));
  groups.push({ key: "support", label: t("clinic.settings.group.support"), items: [{ href: "/clinic/guides", label: t("clinic.nav.guides") }] });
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
