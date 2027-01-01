import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { translator } from "@/lib/clinic/messages";
import { listForms, listServices } from "@/lib/dal/clinic/catalogue";
import { clinicLook } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { Builder } from "./Builder";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.forms") };
}

export default async function FormBuilderPage({ params }: PageProps<"/clinic/forms/[id]">) {
  const session = await requirePermission("clinic.manage");
  const { id } = await params;
  const [forms, { services }, look] = await Promise.all([listForms({ drafts: true }), listServices(), clinicLook(session.branch.id)]);
  const form = forms.find((f) => f.id === id);
  if (!form && id !== "new") notFound();
  // The paragraphs that only say what to write, in whichever language the form was begun.
  const samples = (["id", "en"] as const).flatMap((l) => (["consent", "waiver"] as const).map((k) => translator(l)(`clinic.template.${k}.text`)));
  return (
    <Builder
      samples={samples}
      brand={look.brand} logo={look.logo} links={look.links}
      services={services.map((s) => ({ id: s.id, name: s.name }))}
      initial={form ? { id: form.id, name: form.name, subheading: form.subheading, color: form.color, fields: form.fields, requirement: form.requirement, expiresMonths: form.expiresMonths, serviceIds: form.serviceIds, autoSend: form.autoSend, showLogo: form.showLogo, draft: form.draft } : null}
    />
  );
}
