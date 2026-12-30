import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { CLIENT_SORTS, clientWords, listClients } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { Icon } from "../../_ui/icons";
import { FilterSelect, Pager, SearchBox } from "../../_ui/lists";
import { TitleBar } from "../../_ui/parts";
import { create } from "../../_ui/styles";
import { ClientRows } from "./ClientRows";
import { clientTabs } from "./tabs";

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
  const category = typeof query.category === "string" ? query.category.slice(0, 80) : "";
  const sort = CLIENT_SORTS.find((s) => s === query.sort) ?? "name";
  const [{ rows, total, pages }, words] = await Promise.all([listClients({ query: q, archived, page, category, sort }), clientWords()]);
  return (
    <>
      <TitleBar title={t("clinic.nav.clients")} tabs={clientTabs(t)} />
      <ClientRows rows={rows} total={total} mayMerge={can(session.grant, "clinic.manage") && !archived}>
        <Link href="/clinic/clients/new" className={create}><Icon name="plus" size={18} /> {t("clinic.client.new")}</Link>
        <SearchBox placeholder={t("clinic.client.searchAll")} className="w-full sm:w-64" />
        <FilterSelect name="show" label={t("common.status")} options={[{ value: "", label: t("clinic.client.active") }, { value: "archived", label: t("clinic.client.archived") }]} />
        {words.categories.length > 0 && <FilterSelect name="category" label={t("clinic.client.category")} options={[{ value: "", label: t("clinic.client.everyCategory") }, ...words.categories.map((c) => ({ value: c, label: c }))]} />}
        <FilterSelect name="sort" label={t("clinic.client.sort")} usual="name" options={CLIENT_SORTS.map((s) => ({ value: s, label: t(`clinic.client.sorts.${s}`) }))} />
      </ClientRows>
      <Pager page={page} pages={pages} />
    </>
  );
}
