import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Card, Chip, EmptyState, PageHeader, buttonPrimary } from "@/components/ui";
import { requirePermission } from "@/lib/dal/session";
import { hasOtherShelves, listTransfers } from "@/lib/dal/transfers";
import { formatDateTime } from "@/lib/format/date";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("nav.transfers") };
}

/** Stock that came to this clinic or left it. What is still on its way stands first. */
export default async function TransfersPage() {
  const session = await requirePermission("stock.transfer");
  const t = await getTranslations();
  const { locale } = session.user;
  const [rows, others] = await Promise.all([listTransfers(200), hasOtherShelves()]);
  const state = (r: (typeof rows)[number]) => (r.cancelledAt ? "cancelled" : r.receivedAt ? "received" : r.incoming ? "toReceive" : "sent");

  return (
    <>
      <PageHeader
        title={t("nav.transfers")} subtitle={t("transfers.hint")}
        actions={others && <Link href="/transfers/new" className={`${buttonPrimary} max-sm:min-h-11`}>{t("transfers.new")}</Link>}
      />
      {rows.length === 0 ? (
        <Card className="p-6"><EmptyState title={t(others ? "transfers.none" : "transfers.nowhere")} /></Card>
      ) : (
        <Card tour="transfer-list">
          <ul className="divide-y divide-rule">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/transfers/${r.id}`} className={`flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-3 text-sm hover:bg-surface-2 ${r.cancelledAt ? "text-muted" : ""}`}>
                  <span className="min-w-0 flex-1 basis-52">
                    <span className="block font-medium">{r.from} → {r.to}</span>
                    <span className="block text-xs text-muted"><span className="font-mono">{r.number}</span> · {formatDateTime(r.sentAt, locale)} · {r.sentBy}</span>
                  </span>
                  <span className="tabular text-xs text-muted">{t("transfers.count", { count: r.products })}</span>
                  <Chip tone={state(r) === "toReceive" ? "warning" : state(r) === "sent" ? "accent" : "neutral"}>{t(`transfers.state.${state(r)}`)}</Chip>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
