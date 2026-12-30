import { notFound } from "next/navigation";
import { ClinicError } from "@/lib/dal/clinic/book";
import { readEmployee } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { isUuid } from "@/lib/format/ids";

/** One person for any of their tabs, or a 404. */
export async function loadEmployee(params: Promise<{ id: string }>) {
  await requirePermission("clinic.manage");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  await getSettings();
  const data = await readEmployee(id).catch((error) => {
    if (error instanceof ClinicError) return null;
    throw error;
  });
  if (!data) notFound();
  return { id, ...data };
}

/** Somebody's details as the form holds them; for somebody new, what is usual. */
export function startForm({ id, account, employee: e }: Awaited<ReturnType<typeof loadEmployee>>) {
  return {
    userId: id, displayName: e?.displayName ?? account.name, title: e?.title ?? "", bio: e?.bio ?? "", onlineBookable: e?.onlineBookable ?? true, active: e?.active ?? true,
    details: {
      onBook: e?.onBook ?? true, onSite: e?.onSite ?? true, contractor: e?.contractor ?? false, color: e?.color ?? null, email: e?.email ?? null, phone: e?.phone ?? null,
      address: e?.address ?? null, birthday: e?.birthday ?? null, hiredOn: e?.hiredOn ?? null, leftOn: e?.leftOn ?? null, notifyEmail: e?.notifyEmail ?? false,
      services: e?.services ?? null, branchId: e?.branchId ?? null, sortOrder: e?.sortOrder ?? 0,
    },
  };
}
