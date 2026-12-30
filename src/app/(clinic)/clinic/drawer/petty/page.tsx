import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { EntriesPage } from "../EntriesPage";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.drawer.petty") };
}

export default function Page() {
  return <EntriesPage kind="petty" />;
}
