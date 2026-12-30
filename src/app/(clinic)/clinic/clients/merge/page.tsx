import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { readClient } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { TitleBar } from "../../../_ui/parts";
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
  const both = await Promise.all([a, b].map(readClient));
  return (
    <>
      <TitleBar title={t("clinic.client.merge")} />
      <div className="mx-auto w-full max-w-3xl p-3 sm:p-5">
        <Merge
          options={both.map(({ client, stats, balance }) => ({
            id: client.id, name: `${client.firstName} ${client.lastName}`.trim(), number: client.clientNumber,
            phone: client.phone, email: client.email, visits: stats.visits, balance,
          }))}
        />
      </div>
    </>
  );
}
