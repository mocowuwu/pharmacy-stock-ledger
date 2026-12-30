import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { bookingPage } from "@/lib/dal/clinic/online";
import { Analytics } from "./_ui/Analytics";
import { Frame, Notice } from "./_ui/Frame";
import { Door } from "./Door";
import { BookingFlow } from "./BookingFlow";

export async function generateMetadata(): Promise<Metadata> {
  const [t, { name }] = await Promise.all([getTranslations(), bookingPage()]);
  return { title: t("clinic.public.title", { name: name ?? t("app.name") }), robots: { index: false } };
}

export default async function BookPage({ searchParams }: PageProps<"/book">) {
  const t = await getTranslations();
  const { catalogue, ...look } = await bookingPage();
  // A link to one service opens with it already chosen.
  const wanted = (await searchParams).service;
  const service = catalogue?.services.find((s) => s.id === wanted && s.employeeIds.length > 0)?.id ?? null;
  const brand = look.name ?? t("app.name");
  return (
    <Frame named={!catalogue || catalogue.services.length === 0} brand={brand} logo={look.logo} color={look.color} action={look.gifts ? <Link href="/book/gift-cards" className="ml-auto inline-flex min-h-11 shrink-0 items-center text-sm font-medium text-accent underline underline-offset-4">{t("clinic.nav.giftCards")}</Link> : undefined}>
      <Analytics id={look.analyticsId} />
      {look.locked ? <Door /> : catalogue && catalogue.services.length > 0 ? (
        <BookingFlow catalogue={catalogue} brand={brand} look={look} service={service} />
      ) : (
        <Notice title={t("clinic.errors.online_off")}>{look.phone && <p className="tabular font-medium">{look.phone}</p>}</Notice>
      )}
    </Frame>
  );
}
