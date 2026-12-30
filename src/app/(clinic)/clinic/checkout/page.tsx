import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { closedTickets, openTickets } from "@/lib/dal/clinic/checkout";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Avatar, Panel, StatusTag, TitleBar } from "../../_ui/parts";
import { NewTransaction } from "./NewTransaction";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.checkout") };
}

export default async function CheckoutPage() {
  const session = await requirePermission("clinic.checkout");
  await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const [open, closed] = await Promise.all([openTickets(), closedTickets()]);
  const row = "flex min-h-16 items-center gap-3 px-4 py-2.5 hover:bg-accent-soft";
  return (
    <>
      <TitleBar title={t("clinic.nav.checkout")} actions={<NewTransaction canAdd={can(session.grant, "clinic.clients")} />} />
      <div className="mx-auto grid w-full max-w-6xl gap-4 p-3 sm:p-5 lg:grid-cols-2">
        <Panel title={`${t("clinic.checkout.open")} (${open.length})`}>
          {open.length === 0 && <p className="p-6 text-center text-muted">{t("clinic.checkout.noneOpen")}</p>}
          <ul className="divide-y divide-rule">
            {open.map((r) => (
              <li key={r.id}>
                <Link href={`/clinic/checkout/${r.id}`} className={row}>
                  <Avatar name={r.clientName ?? "?"} />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate font-semibold">{r.clientName ?? t("clinic.book.walkIn")}</span>
                    <span className="block truncate text-muted">{r.lines ?? r.number}</span>
                    <span className="tabular block text-xs text-faint">{formatDateTime(r.startsAt ?? r.createdAt, locale)}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1"><span className="tabular text-sm font-semibold">{formatMoney(Number(r.amount))}</span>{r.startsAt && <StatusTag status={r.status} />}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title={t("clinic.checkout.recent")}>
          {closed.length === 0 && <p className="p-6 text-center text-muted">{t("clinic.checkout.noneClosed")}</p>}
          <ul className="divide-y divide-rule">
            {closed.map((r) => (
              <li key={r.id}>
                <Link href={`/clinic/tickets/${r.id}`} className={row}>
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate font-semibold">{r.clientName ?? t("clinic.book.walkIn")}</span>
                    <span className="tabular block text-muted">{r.number} · {formatDateTime(r.closedAt!, locale)}</span>
                  </span>
                  {r.status === "voided" && <StatusTag status="voided" />}
                  <span className="tabular text-sm font-semibold">{formatMoney(r.total ?? 0)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
