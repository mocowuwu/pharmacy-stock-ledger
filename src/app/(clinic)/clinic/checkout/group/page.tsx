import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { bookingChoices, readTicket } from "@/lib/dal/clinic/book";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { GroupCheckout } from "./GroupCheckout";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.checkout.group") };
}

export default async function GroupCheckoutPage({ searchParams }: PageProps<"/clinic/checkout/group">) {
  await requirePermission("clinic.checkout");
  const { tickets, payer } = await searchParams;
  const ids = typeof tickets === "string" ? [...new Set(tickets.split(","))].filter(isUuid).slice(0, 20) : [];
  if (ids.length === 0) redirect("/clinic/checkout");
  const found = await Promise.all(ids.map((id) => readTicket(id).catch(() => null)));
  // Paid or cancelled by somebody else in the meantime: it is simply not here.
  const open = found.filter((x) => x != null).filter((x) => x.status === "scheduled" || x.status === "checked_in");
  if (open.length === 0) redirect("/clinic/checkout");
  const [choices, options] = await Promise.all([bookingChoices(open[0].branchId), readClinicOptions(open[0].branchId)]);
  return <GroupCheckout tickets={open} first={typeof payer === "string" ? payer : null} promotions={choices.promotions} employees={choices.employees} options={options.payments} tips={options.tickets} />;
}
