import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { dashboardAccounts } from "@/lib/dal/dashboard";
import { requireSession } from "@/lib/dal/session";
import { DEFAULT_LAYOUT, WIDGETS } from "@/lib/dashboard/widgets";
import { Alert } from "../../../_ui/form";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { ArrangeForm } from "./ArrangeForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("dashboardEditor.title") };
}

/**
 * Where the owner builds each account's dashboard.
 *
 * Owner only, and not a permission. The server action and the DAL check again
 * -- this redirect is the courtesy, not the control.
 */
export default async function ArrangeDashboardsPage({ searchParams }: PageProps<"/clinic/dashboard/arrange">) {
  const session = await requireSession();
  if (!session.user.isOwner) redirect("/");

  const t = await getTranslations();
  const query = await searchParams;
  const accounts = await dashboardAccounts();
  const chosen = accounts.find((account) => account.id === query.user) ?? accounts[0]!;

  // Listed widgets first, in their saved order; the rest follow, switched off.
  const order = chosen.custom ?? [...DEFAULT_LAYOUT];
  const rows = [
    ...order.map((key) => ({ key, on: true })),
    ...WIDGETS.filter((key) => !order.includes(key)).map((key) => ({ key, on: false })),
  ].map((row) => ({ ...row, allowed: chosen.allowed.includes(row.key) }));

  return (
    <>
      <RecordBar over={t("dashboardEditor.title")} title={chosen.fullName} close="/clinic/dashboard" />
      <div className={column}>
        <p className="text-sm text-muted">{t("dashboardEditor.subtitle")}</p>
        {query.saved === "1" && <Alert tone="notice">{t("dashboardEditor.saved")}</Alert>}
        {query.saved === "reset" && <Alert tone="notice">{t("dashboardEditor.savedReset")}</Alert>}
        {typeof query.error === "string" && <Alert>{t(`errors.${query.error}`)}</Alert>}
        <nav aria-label={t("dashboardEditor.accounts")} className="flex flex-wrap gap-2">
          {accounts.map((account) => (
            <Link
              key={account.id}
              href={`/clinic/dashboard/arrange?user=${account.id}`}
              aria-current={account.id === chosen.id ? "true" : undefined}
              className={`flex min-h-11 items-center gap-2 rounded border px-3 text-sm ${account.id === chosen.id ? "border-accent bg-accent-soft text-accent" : "border-field bg-surface"}`}
            >
              <span className="font-medium">{account.fullName}</span>
              <span className="text-xs text-muted">{account.custom === null ? t("dashboardEditor.isDefault") : t("dashboardEditor.isCustom")}</span>
            </Link>
          ))}
        </nav>
        <p className="text-sm text-muted">{t("dashboardEditor.permissionNote")}</p>
        {/* Keyed by account: switching accounts must reset the arrangement. */}
        <ArrangeForm key={chosen.id} userId={chosen.id} rows={rows} />
      </div>
    </>
  );
}
