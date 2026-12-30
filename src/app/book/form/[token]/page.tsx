import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { formPage } from "@/lib/dal/clinic/portal";
import { publicClinic } from "@/lib/dal/clinic/public";
import { DeadLink, Frame, Notice } from "../../_ui/Frame";
import { LinkForm } from "./LinkForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.form.pageTitle"), robots: { index: false }, referrer: "no-referrer" };
}

export default async function FormLinkPage({ params }: PageProps<"/book/form/[token]">) {
  const { token } = await params;
  const [t, clinic, page] = [await getTranslations(), await publicClinic(), await formPage(token)];
  const brand = clinic.name ?? t("app.name");
  return (
    <Frame brand={brand} logo={clinic.logo} color={clinic.options.site.color} flush={page != null && !page.done}>
      {!page ? <DeadLink phone={clinic.phone} /> : page.done ? <Notice title={t("clinic.form.alreadySent")}>{t("clinic.form.alreadySentHint")}</Notice> : (
        <LinkForm token={token} name={page.name} form={page.form} known={page.known} brand={brand} logo={clinic.logo} />
      )}
    </Frame>
  );
}
