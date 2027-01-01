import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { moduleFlags } from "@/lib/catalogue/modules";
import { requireSession } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { guidesFor } from "@/lib/tutorials/guides";
import { Icon } from "../../_ui/icons";
import { Panel, TitleBar } from "../../_ui/parts";
import { column } from "../../_ui/styles";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.guides") };
}

/** Every guide this account has a use for, in the order the work happens. The first is the one to read first. */
export default async function GuidesPage() {
  const session = await requireSession();
  const t = await getTranslations();
  const guides = guidesFor({ grant: session.grant, flags: moduleFlags(await getSettings()), several: session.branches.length > 1 });
  const list = (some: typeof guides) => (
    <ul className="divide-y divide-rule border-t border-rule">
      {some.map((g) => (
        <li key={g.key}>
          <Link href={`/clinic/guides/${g.key}`} className="flex min-h-14 items-center gap-4 px-5 py-2.5 hover:bg-surface-2">
            <span className="min-w-0 flex-1 text-sm"><span className="block font-medium">{t(`guides.items.${g.key}.title`)}</span><span className="block text-muted">{t(`guides.items.${g.key}.summary`)}</span></span>
            <Icon name="right" size={16} className="text-muted" />
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <TitleBar title={t("clinic.nav.guides")} />
      <div className={column}>
        <Panel title={t("guides.startHere")}>{list(guides.slice(0, 1))}</Panel>
        {guides.length > 1 && <Panel title={t("guides.forYou")}>{list(guides.slice(1))}</Panel>}
        <p className="text-sm text-muted">{t("guides.notListed")}</p>
      </div>
    </>
  );
}
