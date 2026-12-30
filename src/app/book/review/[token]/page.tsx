import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { reviewPage } from "@/lib/dal/clinic/portal";
import { publicClinic } from "@/lib/dal/clinic/public";
import { DeadLink, Frame, Notice } from "../../_ui/Frame";
import { ReviewForm } from "./ReviewForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.review.pageTitle"), robots: { index: false }, referrer: "no-referrer" };
}

export default async function ReviewPage({ params }: PageProps<"/book/review/[token]">) {
  const { token } = await params;
  const [t, clinic, page] = [await getTranslations(), await publicClinic(), await reviewPage(token)];
  const brand = clinic.name ?? t("app.name");
  return (
    <Frame brand={brand} logo={clinic.logo} color={clinic.options.site.color}>
      {!page ? <DeadLink phone={clinic.phone} /> : page.done ? <Notice title={t("clinic.review.already")} /> : <ReviewForm token={token} name={page.name} brand={brand} visit={[page.services.join(", "), page.employees.join(", ")].filter(Boolean).join(" · ")} />}
    </Frame>
  );
}
