import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listMessages, type MessageView } from "@/lib/dal/clinic/messages";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { TitleBar } from "../../_ui/parts";
import { plain } from "../../_ui/styles";
import { MessageList } from "./MessageList";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.messages") };
}

const VIEWS: readonly MessageView[] = ["waiting", "sent", "problems"];

export default async function MessagesPage({ searchParams }: PageProps<"/clinic/messages">) {
  const session = await requirePermission("clinic.book");
  await getSettings();
  const t = await getTranslations();
  const asked = (await searchParams).view;
  const view = VIEWS.find((v) => v === asked) ?? "waiting";
  const rows = await listMessages(view);
  return (
    <>
      <TitleBar
        title={t("clinic.nav.messages")}
        tabs={VIEWS.map((v) => ({ href: `/clinic/messages?view=${v}`, label: t(`clinic.message.view.${v}`), current: v === view }))}
        actions={can(session.grant, "clinic.manage") && <Link className={plain} href="/clinic/settings/messages">{t("clinic.nav.settings")}</Link>}
      >
        <p className="text-sm text-muted">{t(`clinic.message.viewHint.${view}`)}</p>
      </TitleBar>
      <div className="sm:px-6"><MessageList key={view} rows={rows} view={view} now={new Date().toISOString()} /></div>
    </>
  );
}
