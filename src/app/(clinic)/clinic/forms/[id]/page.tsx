import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listForms, listServices } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { Builder } from "./Builder";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.forms") };
}

export default async function FormBuilderPage({ params }: PageProps<"/clinic/forms/[id]">) {
  await requirePermission("clinic.manage");
  const { id } = await params;
  const [forms, { services }] = await Promise.all([listForms(), listServices()]);
  const form = forms.find((f) => f.id === id);
  if (!form && id !== "new") notFound();
  return (
    <Builder
      services={services.map((s) => ({ id: s.id, name: s.name }))}
      initial={form ? { id: form.id, name: form.name, subheading: form.subheading, color: form.color, fields: form.fields, requirement: form.requirement, expiresMonths: form.expiresMonths, serviceIds: form.serviceIds } : null}
    />
  );
}
