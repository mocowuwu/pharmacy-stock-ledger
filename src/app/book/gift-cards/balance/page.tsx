import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { publicClinic } from "@/lib/dal/clinic/public";
import { clinicIn } from "../../_ui/clinic";
import { Frame, Notice } from "../../_ui/Frame";
import { Balance } from "./Balance";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.gift.checkBalance"), robots: { index: false } };
}

export default async function BalancePage({ searchParams }: PageProps<"/book/gift-cards/balance">) {
  const wanted = await clinicIn(searchParams);
  const [t, clinic] = [await getTranslations(), await publicClinic(wanted)];
  return (
    <Frame brand={clinic.name ?? t("app.name")} logo={clinic.logo} color={clinic.options.onlineGifts.color}>
      {clinic.on ? <Balance clinic={wanted ?? null} /> : <Notice title={t("clinic.gift.off")} />}
    </Frame>
  );
}
