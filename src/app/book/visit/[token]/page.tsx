import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { visitPage } from "@/lib/dal/clinic/portal";
import { publicClinic } from "@/lib/dal/clinic/public";
import { today } from "@/lib/format/date";
import { DeadLink, Frame } from "../../_ui/Frame";
import { VisitCard } from "../../_ui/VisitCard";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.visit.pageTitle"), robots: { index: false }, referrer: "no-referrer" };
}

export default async function VisitPage({ params }: PageProps<"/book/visit/[token]">) {
  const { token } = await params;
  const [t, clinic, visit] = [await getTranslations(), await publicClinic(), await visitPage({ token })];
  return (
    <Frame brand={clinic.name ?? t("app.name")} logo={clinic.logo} color={clinic.options.site.color}>
      {visit ? <VisitCard visit={visit} by={{ token }} today={today()} brand={clinic.name ?? t("app.name")} place={clinic.address} phone={clinic.phone} payWords={clinic.options.site.payWords} /> : <DeadLink phone={clinic.phone} />}
    </Frame>
  );
}
