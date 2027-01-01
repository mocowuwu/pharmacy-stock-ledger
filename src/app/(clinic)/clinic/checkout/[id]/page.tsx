import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { bookingChoices, ClinicError, readTicket } from "@/lib/dal/clinic/book";
import { checkoutOffers } from "@/lib/dal/clinic/checkout";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { isUuid } from "@/lib/format/ids";
import { Checkout } from "./Checkout";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.checkout") };
}

export default async function CheckoutTicketPage({ params, searchParams }: PageProps<"/clinic/checkout/[id]">) {
  const session = await requirePermission("clinic.checkout");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { group } = await searchParams;
  const ticket = await readTicket(id).catch((error) => {
    if (error instanceof ClinicError) return null;
    throw error;
  });
  if (!ticket) notFound();
  if (ticket.closedAt) redirect(`/clinic/tickets/${id}`);
  if (ticket.status !== "scheduled" && ticket.status !== "checked_in") redirect("/clinic/checkout");
  const [settings, choices, offers] = await Promise.all([
    getSettings(),
    bookingChoices(ticket.branchId),
    checkoutOffers({ promotionIds: ticket.offers.promotionIds, at: ticket.startsAt, branchId: ticket.branchId }),
  ]);
  const ids = typeof group === "string" ? group.split(",").filter(isUuid) : [];
  return (
    <Checkout
      ticket={ticket} choices={choices} offers={offers} group={ids.length > 1 && ids.includes(id) ? ids : null}
      rights={{
        price: can(session.grant, "clinic.price"), addClient: can(session.grant, "clinic.clients"),
        products: can(session.grant, "sales.create"), batch: can(session.grant, "sales.batch_override"), scan: settings.barcodesEnabled, manage: can(session.grant, "clinic.manage"), refund: can(session.grant, "clinic.refund"),
      }}
    />
  );
}
