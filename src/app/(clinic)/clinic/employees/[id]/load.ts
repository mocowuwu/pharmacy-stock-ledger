import { notFound, redirect } from "next/navigation";
import { can, canAny } from "@/lib/auth/permissions";
import { ClinicError } from "@/lib/dal/clinic/book";
import { readEmployee } from "@/lib/dal/clinic/catalogue";
import { requireSession } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { isUuid } from "@/lib/format/ids";

/**
 * One person for any of their tabs, or a 404. `account` is for the two about
 * signing in, which whoever manages accounts opens too, staff list or not.
 */
export async function loadEmployee(params: Promise<{ id: string }>, about: "work" | "account" = "work") {
  const session = await requireSession();
  if (!canAny(session.grant, ["clinic.manage", "users.manage"])) redirect("/");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  await getSettings();
  const data = await readEmployee(id).catch((error) => {
    if (error instanceof ClinicError) return null;
    throw error;
  });
  if (!data) notFound();
  if (about === "work" && !data.mayManage) redirect(`/clinic/employees/${id}/account`);
  return { id, ...data, mayAttendance: can(session.grant, "attendance.view") };
}

/** Somebody's details as the form holds them; for somebody new, what is usual. */
export function startForm({ id, account, employee: e, home }: Awaited<ReturnType<typeof loadEmployee>>) {
  return {
    userId: id, displayName: e?.displayName ?? account.name, title: e?.title ?? "", bio: e?.bio ?? "", onlineBookable: e?.onlineBookable ?? true, active: e?.active ?? true,
    details: {
      onBook: e?.onBook ?? true, onSite: e?.onSite ?? true, contractor: e?.contractor ?? false, color: e?.color ?? null, email: e?.email ?? null, phone: e?.phone ?? null,
      address: e?.address ?? null, birthday: e?.birthday ?? null, hiredOn: e?.hiredOn ?? null, leftOn: e?.leftOn ?? null, notifyEmail: e?.notifyEmail ?? false,
      services: e?.services ?? null, branchId: home, sortOrder: e?.sortOrder ?? 0,
    },
  };
}
