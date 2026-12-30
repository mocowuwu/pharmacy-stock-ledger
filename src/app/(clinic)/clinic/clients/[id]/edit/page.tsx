import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { readClient } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { TitleBar } from "../../../../_ui/parts";
import { ClientForm } from "../../ClientForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.clients") };
}

export default async function EditClientPage({ params }: PageProps<"/clinic/clients/[id]/edit">) {
  await requirePermission("clinic.clients");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { client, referrer } = await readClient(id);
  return (
    <>
      <TitleBar title={`${client.firstName} ${client.lastName}`} />
      <div className="mx-auto w-full max-w-3xl p-3 sm:p-5">
        <ClientForm
          id={id} referrer={referrer && { ...referrer, phone: null }}
          initial={{
            firstName: client.firstName, lastName: client.lastName, phone: client.phone, email: client.email, address: client.address,
            city: client.city, birthday: client.birthday, category: client.category, heardFrom: client.heardFrom,
            remindBy: client.remindBy === "email" || client.remindBy === "none" ? client.remindBy : "whatsapp", promoOptIn: client.promoOptIn,
          }}
        />
      </div>
    </>
  );
}
