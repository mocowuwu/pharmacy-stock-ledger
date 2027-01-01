import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { visitPage } from "@/lib/dal/clinic/portal";
import { publicClinic } from "@/lib/dal/clinic/public";
import { today } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { plain } from "../../../_ui/look";
import { Frame, Notice } from "../../../_ui/Frame";
import { VisitCard } from "../../../_ui/VisitCard";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.visit.pageTitle"), robots: { index: false } };
}

export default async function MyVisitPage({ params }: PageProps<"/book/account/visits/[id]">) {
  const { id } = await params;
  const [t, visit] = [await getTranslations(), isUuid(id) ? await visitPage({ ticketId: id }) : null];
  const clinic = await publicClinic(visit?.branchId);
  return (
    <Frame brand={clinic.name ?? t("app.name")} logo={clinic.logo} color={clinic.options.site.color} action={<Link href="/book/account" className={plain}>{t("clinic.account.title")}</Link>}>
      {visit ? <VisitCard visit={visit} by={{ ticketId: id }} today={today()} brand={clinic.name ?? t("app.name")} place={clinic.address} phone={clinic.phone} payWords={clinic.options.site.payWords} /> : (
        <Notice title={t("clinic.errors.ticket_not_found")}><Link href="/book/account" className="text-accent underline">{t("clinic.account.title")}</Link></Notice>
      )}
    </Frame>
  );
}
