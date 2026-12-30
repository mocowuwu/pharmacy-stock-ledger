import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { translator, wordsFor } from "@/lib/clinic/messages";
import { sendingState } from "@/lib/dal/clinic/messages";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { ReviewSettings } from "./ReviewSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.reviews") };
}

export default async function ReviewsPage() {
  await requirePermission("clinic.manage");
  const [options, state, settings] = await Promise.all([readClinicOptions(), sendingState(), getSettings()]);
  const usual = wordsFor(translator(settings.receiptLocale as "id" | "en"), "review", { subject: null, body: null });
  return <ReviewSettings initial={options.reviews} usual={usual} mail={state.mail} site={state.links} color={options.site.color} />;
}
