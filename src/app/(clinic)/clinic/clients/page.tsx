import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { inputBase, inputClass } from "@/components/ui";
import { can } from "@/lib/auth/permissions";
import { listClients } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { outline, pill, TitleBar } from "../../_ui/parts";
import { ClientRows } from "./ClientRows";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.clients") };
}

export default async function ClientsPage({ searchParams }: PageProps<"/clinic/clients">) {
  const session = await requirePermission("clinic.clients");
  const t = await getTranslations();
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q.slice(0, 80) : "";
  const archived = query.show === "archived";
  const page = Math.max(1, Math.min(10_000, Math.trunc(Number(query.page)) || 1));
  const { rows, total, pages } = await listClients({ query: q, archived, page });
  const link = (to: number) => `/clinic/clients?${new URLSearchParams({ q, show: archived ? "archived" : "active", page: String(to) })}`;
  return (
    <>
      <TitleBar title={t("clinic.nav.clients")} actions={<Link href="/clinic/clients/new" className={pill}>{t("clinic.client.new")}</Link>} />
      <div className="mx-auto w-full max-w-6xl p-3 sm:p-5">
        <form className="mb-3 flex flex-wrap gap-2.5">
          <div className="min-w-0 flex-1 basis-60"><input type="search" name="q" defaultValue={q} placeholder={t("clinic.client.searchAll")} aria-label={t("clinic.client.searchAll")} className={inputClass} /></div>
          <select name="show" defaultValue={archived ? "archived" : "active"} aria-label={t("common.status")} className={inputBase}>
            <option value="active">{t("clinic.client.active")}</option>
            <option value="archived">{t("clinic.client.archived")}</option>
          </select>
          <button className={outline}>{t("common.search")}</button>
        </form>
        <ClientRows rows={rows} total={total} mayMerge={can(session.grant, "clinic.manage") && !archived} />
        {pages > 1 && (
          <nav className="mt-4 flex items-center justify-center gap-3 text-sm">
            {page > 1 && <Link className={outline} href={link(page - 1)}>{t("clinic.book.previous")}</Link>}
            <span className="tabular text-muted">{t("clinic.page", { page, pages })}</span>
            {page < pages && <Link className={outline} href={link(page + 1)}>{t("clinic.book.next")}</Link>}
          </nav>
        )}
      </div>
    </>
  );
}
