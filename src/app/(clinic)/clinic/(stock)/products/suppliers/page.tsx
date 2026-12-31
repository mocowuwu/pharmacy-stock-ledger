import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { listSuppliers } from "@/lib/dal/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { Suppliers } from "./Suppliers";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.suppliers") };
}

export default async function SuppliersPage() {
  const session = await requirePermission("items.view");
  const rows = await listSuppliers();
  return (
    <Suppliers
      edit={can(session.grant, "suppliers.manage")}
      rows={rows.map((s) => ({ id: s.id, isSystem: s.isSystem, name: s.name, contactPerson: s.contactPerson ?? "", phone: s.phone ?? "", email: s.email ?? "", address: s.address ?? "", notes: s.notes ?? "" }))}
    />
  );
}
