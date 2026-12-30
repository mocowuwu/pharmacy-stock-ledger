import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { bookingChoices, ClinicError, readTicket } from "@/lib/dal/clinic/book";
import { checkoutTaxMode } from "@/lib/dal/clinic/checkout";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { Checkout } from "./Checkout";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.checkout") };
}

export default async function CheckoutTicketPage({ params }: PageProps<"/clinic/checkout/[id]">) {
  const session = await requirePermission("clinic.checkout");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [ticket, choices, taxMode] = await Promise.all([
    readTicket(id).catch((error) => {
      if (error instanceof ClinicError) return null;
      throw error;
    }),
    bookingChoices(), checkoutTaxMode(),
  ]);
  if (!ticket) notFound();
  if (ticket.closedAt) redirect(`/clinic/tickets/${id}`);
  if (ticket.status !== "scheduled" && ticket.status !== "checked_in") redirect("/clinic/checkout");
  return (
    <Checkout
      ticket={ticket} choices={choices} taxOnTop={taxMode === "exclusive"}
      rights={{ price: can(session.grant, "clinic.price"), addClient: can(session.grant, "clinic.clients"), products: can(session.grant, "sales.create") }}
    />
  );
}
