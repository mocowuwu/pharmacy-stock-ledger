import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { readClient } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { formatDate } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatRateBps } from "@/lib/format/money";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { Merge } from "./Merge";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.client.merge") };
}

export default async function MergePage({ searchParams }: PageProps<"/clinic/clients/merge">) {
  await requirePermission("clinic.manage");
  const { a, b } = await searchParams;
  if (typeof a !== "string" || typeof b !== "string" || !isUuid(a) || !isUuid(b)) notFound();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const both = await Promise.all([a, b].map(readClient));
  return (
    <>
      <RecordBar title={t("clinic.client.merge")} close="/clinic/clients" />
      <div className={column}>
        <Merge
          options={both.map(({ client, stats, balance }) => ({
            id: client.id, name: `${client.firstName} ${client.lastName}`.trim(), number: client.clientNumber,
            phone: client.phone, email: client.email, visits: stats.visits, balance,
            details: {
              name: `${client.firstName} ${client.lastName}`.trim(), phone: client.phone ?? "", email: client.email ?? "",
              address: [client.address, client.city, client.province, client.postalCode].filter(Boolean).join(", "),
              birthday: client.birthday ? formatDate(client.birthday, locale) : "", category: client.category ?? "", heardFrom: client.heardFrom ?? "",
              discount: client.serviceDiscountBps + client.productDiscountBps > 0 || client.categoryDiscounts?.length || client.discountLevelId ? `${formatRateBps(client.serviceDiscountBps)} / ${formatRateBps(client.productDiscountBps)}` : "",
            },
          }))}
        />
      </div>
    </>
  );
}
