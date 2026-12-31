import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { branchPeople, listBranches } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { Branches } from "./Branches";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.locations") };
}

export default async function LocationsPage() {
  const session = await requirePermission("clinic.manage");
  const [rows, people] = await Promise.all([listBranches(), can(session.grant, "users.manage") ? branchPeople() : null]);
  return <Branches rows={rows} people={people} />;
}
