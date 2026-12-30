import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { joinPage } from "@/lib/dal/clinic/portal";
import { publicClinic } from "@/lib/dal/clinic/public";
import { DeadLink, Frame } from "../../../_ui/Frame";
import { Join } from "../../Account";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.account.title"), robots: { index: false }, referrer: "no-referrer" };
}

export default async function JoinPage({ params }: PageProps<"/book/account/join/[token]">) {
  const { token } = await params;
  const [t, clinic, client] = [await getTranslations(), await publicClinic(), await joinPage(token)];
  return (
    <Frame brand={clinic.name ?? t("app.name")} logo={clinic.logo} color={clinic.options.site.color}>
      {client ? <Join token={token} name={client.name} contact={client.phone ?? client.email ?? ""} /> : <DeadLink phone={clinic.phone} />}
    </Frame>
  );
}
