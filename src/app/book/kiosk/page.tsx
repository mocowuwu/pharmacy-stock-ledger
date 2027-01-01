import { clinicFont } from "@/app/fonts/clinic";
import type { Metadata, Viewport } from "next";
import { getTranslations } from "next-intl/server";
import { deskPage } from "@/lib/dal/clinic/desk";
import { brandStyle } from "../_ui/Frame";
import { Kiosk } from "./Kiosk";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.kiosk.title"), robots: { index: false } };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

/** The tablet at the front desk. Without its key it shows how to get one, and nothing of the clinic. */
export default async function KioskPage() {
  const t = await getTranslations();
  const { name, logo, look, catalogue } = await deskPage();
  return (
    <main className={`${clinicFont.variable} clinic branded flex min-h-dvh flex-col bg-background text-foreground ${look.dark ? "night" : ""}`} style={brandStyle(look.color)}>
      {catalogue ? <Kiosk catalogue={catalogue} brand={name ?? t("app.name")} logo={logo} /> : (
        <div className="m-auto max-w-md p-6 text-center">
          <h1 className="text-2xl font-semibold text-balance">{t("clinic.errors.kiosk_off")}</h1>
          <p className="mt-2 text-muted">{t("clinic.kiosk.howTo")}</p>
        </div>
      )}
    </main>
  );
}
