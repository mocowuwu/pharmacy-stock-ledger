import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ClinicError, readClientSummary } from "@/lib/dal/clinic/book";
import { listForms } from "@/lib/dal/clinic/catalogue";
import { clinicLook } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { Fill } from "./Fill";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.forms") };
}

export default async function FillFormPage({ params, searchParams }: PageProps<"/clinic/forms/[id]/fill">) {
  const session = await requirePermission("clinic.view");
  const { id } = await params;
  const { client: clientId, ticket } = await searchParams;
  if (!isUuid(id) || typeof clientId !== "string" || !isUuid(clientId)) notFound();
  const [look, forms, client] = await Promise.all([
    clinicLook(session.branch.id),
    listForms(),
    readClientSummary(clientId).catch((error) => {
      if (error instanceof ClinicError) return null;
      throw error;
    }),
  ]);
  const form = forms.find((f) => f.id === id);
  if (!form || !client) notFound();
  return (
    <Fill
      form={{ id, name: form.name, subheading: form.subheading, color: form.color, fields: form.fields, showLogo: form.showLogo }}
      brand={look.brand} logo={look.logo} known={{ name: client.name, phone: client.phone }}
      client={{ id: clientId, name: client.name }} ticketId={typeof ticket === "string" && isUuid(ticket) ? ticket : null}
    />
  );
}
