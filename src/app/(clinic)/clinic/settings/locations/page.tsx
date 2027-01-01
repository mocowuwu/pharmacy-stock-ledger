import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { branchPeople, listBranches, readSeparation } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { Branches } from "./Branches";
import { Separate } from "./Separate";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.locations") };
}

export default async function LocationsPage() {
  const session = await requirePermission("clinic.manage");
  const [rows, people, separate] = await Promise.all([listBranches(), can(session.grant, "users.manage") ? branchPeople() : null, readSeparation()]);
  // With one location there is nothing to keep apart, unless it was switched on while there were more.
  const several = rows.filter((b) => !b.archived).length > 1;
  return (
    <>
      <Branches rows={rows} people={people} separate={separate.on} />
      {(several || separate.on) && <Separate on={separate.on} mayChange={separate.mayChange} />}
    </>
  );
}
