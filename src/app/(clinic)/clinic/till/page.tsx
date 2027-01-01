import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/dal/session";
import { getSettings, taxNow } from "@/lib/dal/settings";
import { TitleBar } from "../../_ui/parts";
import { Till } from "./Till";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.till") };
}

/** The counter: medicine sold with no visit and no client to it. */
export default async function TillPage() {
  const session = await requirePermission("sales.create");
  const [t, settings, tax] = [await getTranslations(), await getSettings(), await taxNow()];
  return (
    <>
      <TitleBar title={t("clinic.nav.till")} />
      <Till
        tax={tax} scanning={settings.barcodesEnabled}
        may={{ discount: can(session.grant, "sales.discount"), price: can(session.grant, "sales.price_override"), batch: can(session.grant, "sales.batch_override") }}
      />
    </>
  );
}
