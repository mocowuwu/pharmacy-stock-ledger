import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { ClinicError } from "@/lib/clinic/errors";
import { clientWords, readClient } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { column } from "../../../../_ui/styles";
import { ClientForm } from "../../ClientForm";
import { ClientBar } from "../ClientBar";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.clients") };
}

export default async function EditClientPage({ params }: PageProps<"/clinic/clients/[id]/edit">) {
  const session = await requirePermission("clinic.clients");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [profile, words] = await Promise.all([
    readClient(id).catch((error) => {
      if (error instanceof ClinicError) return null;
      throw error;
    }),
    clientWords(),
  ]);
  if (!profile) notFound();
  const { client, referrer } = profile;
  const mayPrice = can(session.grant, "clinic.price");
  const mayNumber = can(session.grant, "clinic.manage");
  return (
    <>
      <ClientBar profile={profile} tab="personal" />
      <div className={column}>
        <ClientForm
          id={id} referrer={referrer && { ...referrer, phone: null }} words={words} mayPrice={mayPrice} mayNumber={mayNumber}
          initial={{
            firstName: client.firstName, lastName: client.lastName, phone: client.phone, email: client.email, address: client.address,
            city: client.city, birthday: client.birthday, category: client.category, heardFrom: client.heardFrom,
            remindBy: client.remindBy === "email" || client.remindBy === "none" ? client.remindBy : "whatsapp", promoOptIn: client.promoOptIn,
            province: client.province, postalCode: client.postalCode, gender: client.gender, keyDates: client.keyDates,
            // Left out for whoever may not set a price, so a save cannot clear it.
            ...(mayPrice ? { serviceDiscountBps: client.serviceDiscountBps, productDiscountBps: client.productDiscountBps, discountNote: client.discountNote, categoryDiscounts: client.categoryDiscounts, discountLevelId: client.discountLevelId } : {}),
            ...(mayNumber ? { clientNumber: client.clientNumber } : {}),
          }}
        />
      </div>
    </>
  );
}
