import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { stopPage } from "@/lib/dal/clinic/portal";
import { publicClinic } from "@/lib/dal/clinic/public";
import { DeadLink, Frame } from "../../_ui/Frame";
import { Stop } from "./Stop";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stop.title"), robots: { index: false }, referrer: "no-referrer" };
}

/** Opening the link changes nothing: mail scanners open every link they see. The button does it. */
export default async function StopPage({ params }: PageProps<"/book/stop/[token]">) {
  const { token } = await params;
  const [t, clinic, page] = [await getTranslations(), await publicClinic(), await stopPage(token)];
  const brand = clinic.name ?? t("app.name");
  return (
    <Frame brand={brand} logo={clinic.logo} color={clinic.options.site.color}>
      {page ? <Stop token={token} brand={brand} stopped={page.stopped} /> : <DeadLink phone={clinic.phone} />}
    </Frame>
  );
}
