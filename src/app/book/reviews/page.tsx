import { clinicFont } from "@/app/fonts/clinic";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { reviewsPage } from "@/lib/dal/clinic/website";
import { clinicIn } from "../_ui/clinic";
import { brandStyle } from "../_ui/Frame";
import { Said } from "../_ui/Said";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.reviews"), robots: { index: false } };
}

/** Nothing but the reviews, to be put inside another website. */
export default async function ReviewsPage({ searchParams }: PageProps<"/book/reviews">) {
  const page = await reviewsPage(await clinicIn(searchParams));
  if (!page) notFound();
  const t = await getTranslations();
  return (
    <main className={`${clinicFont.variable} clinic branded p-4`} style={brandStyle(page.color)}>
      <h1 className="mb-3 text-xl font-semibold">{t("clinic.web.saidAbout", { name: page.name ?? t("app.name") })}</h1>
      {page.reviews.rows.length > 0 ? <Said said={page.reviews} /> : <p className="text-muted">{t("clinic.review.noneYet")}</p>}
    </main>
  );
}
