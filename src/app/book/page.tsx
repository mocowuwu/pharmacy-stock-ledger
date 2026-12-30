import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { bookingPage } from "@/lib/dal/clinic/online";
import { BookingFlow } from "./BookingFlow";

export async function generateMetadata(): Promise<Metadata> {
  const [t, { name }] = await Promise.all([getTranslations(), bookingPage()]);
  return { title: t("clinic.public.title", { name: name ?? t("app.name") }), robots: { index: false } };
}

export default async function BookPage() {
  const t = await getTranslations();
  const { name, phone, catalogue } = await bookingPage();
  const brand = name ?? t("app.name");
  return (
    <main className="clinic flex min-h-dvh flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pt-6 sm:pt-10">
        {catalogue && catalogue.services.length > 0 ? (
          <BookingFlow catalogue={catalogue} brand={brand} phone={phone} />
        ) : (
          <div className="m-auto pb-24 text-center">
            <h1 className="text-2xl font-semibold">{brand}</h1>
            <p className="mt-2 text-muted">{t("clinic.errors.online_off")}</p>
            {phone && <p className="tabular mt-1 font-medium">{phone}</p>}
          </div>
        )}
      </div>
    </main>
  );
}
