import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { APP_VERSION } from "@/lib/app-download";
import { attendanceInstallLink } from "@/lib/attendance/address";
import { can } from "@/lib/auth/permissions";
import { requireSession } from "@/lib/dal/session";
import { APP_USER_AGENT_MARK } from "@/lib/offline/contract";
import { serverAddress } from "@/lib/server-address";
import { CopyLine } from "../../_ui/CopyLine";
import { Alert } from "../../_ui/form";
import { Panel, TitleBar } from "../../_ui/parts";
import { column, neutral, primary } from "../../_ui/styles";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("androidApp.title") };
}

/**
 * Getting the Android app onto a phone, for everybody who signs in: a cashier
 * setting up the till's phone needs this page, and the app gives nobody
 * anything their account does not already have. It is also the one page an
 * attendance account may read, and where somebody with nothing else lands.
 */
export default async function AppPage({ searchParams }: PageProps<"/clinic/app">) {
  const session = await requireSession({ allowAttendee: true });
  const [t, query, head] = [await getTranslations("androidApp"), await searchParams, await headers()];
  const attendee = session.user.kind === "attendee";
  const agent = head.get("user-agent") ?? "";
  const running = agent.includes(APP_USER_AGENT_MARK) ? agent.slice(agent.indexOf(APP_USER_AGENT_MARK) + APP_USER_AGENT_MARK.length).split(/\s/u)[0] : null;
  return (
    <>
      <TitleBar title={t("title")} />
      <div className={column}>
        {attendee && <Alert tone="notice">{t("attendee", { link: attendanceInstallLink(head) })}</Alert>}
        {typeof query.error === "string" && <Alert tone="warning">{query.error === "not_published" ? t("errors.not_published", { version: APP_VERSION }) : t("errors.unreachable")}</Alert>}
        {running && <Alert tone="notice">{running === APP_VERSION ? t("inApp", { version: running }) : t("inAppOlder", { version: running, latest: APP_VERSION })}</Alert>}
        <Panel>
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 pt-5 pb-3">
            <div className="flex items-center gap-4">
              <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-accent">
                <svg width="30" height="30" viewBox="30 30 48 48">
                  <g transform="rotate(-45 54 54)">
                    <path fill="#FFFFFF" d="M54,40.5 L38.5,40.5 A13.5,13.5 0 0 0 25,54 A13.5,13.5 0 0 0 38.5,67.5 L54,67.5 Z" />
                    <path fill="#D9CCFF" d="M54,40.5 L69.5,40.5 A13.5,13.5 0 0 1 83,54 A13.5,13.5 0 0 1 69.5,67.5 L54,67.5 Z" />
                  </g>
                </svg>
              </span>
              <div><p className="text-lg leading-tight">{t("appName")}</p><p className="text-sm text-muted">{t("version", { version: APP_VERSION })}</p></div>
            </div>
            <a href="/settings/app/download" download className={primary}>{t("download")}</a>
          </div>
          <p className="px-5 pb-5 text-sm text-muted">{t("what")}</p>
        </Panel>
        <Panel title={t("stepsTitle")}>
          <ol className="flex list-decimal flex-col gap-3 pr-5 pb-5 pl-10 text-sm">
            {(["1", "2", "3", "4", "5"] as const).map((n) => (
              <li key={n}>{t(`steps.${n}`)}{n === "3" && <span className="mt-1.5 block max-w-md"><CopyLine label={t("steps.3")} value={serverAddress(head)} /></span>}</li>
            ))}
          </ol>
        </Panel>
        {!attendee && (
          <Panel title={t("rolesTitle")}>
            <div className="flex flex-col gap-3 px-5 pb-5 text-sm">
              <p>{t("roles")}</p>
              <p className="text-muted">{t("offline")}</p>
              <div className="flex flex-wrap gap-2.5">
                <Link href="/clinic/guides/phoneApp" className={neutral}>{t("guide")}</Link>
                {can(session.grant, "users.manage") && <Link href="/clinic/settings/phones" className={neutral}>{t("devices")}</Link>}
              </div>
            </div>
          </Panel>
        )}
        <p className="text-xs text-muted">{t("updates")}</p>
      </div>
    </>
  );
}
