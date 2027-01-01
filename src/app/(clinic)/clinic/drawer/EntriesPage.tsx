import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { readDrawer } from "@/lib/dal/clinic/money";
import { requirePermission } from "@/lib/dal/session";
import { TitleBar } from "../../_ui/parts";
import { Entries, NewEntry } from "./Lists";
import { drawerTabs } from "./tabs";

/** Petty cash, or cash taken to the bank: the same list with a different form. */
export async function EntriesPage({ kind }: { kind: "petty" | "drop" }) {
  const session = await requirePermission("clinic.drawer");
  const t = await getTranslations();
  const { entries, categories, mayVoid } = await readDrawer();
  return (
    <>
      <TitleBar title={t("clinic.nav.drawer")} tabs={drawerTabs(t, can(session.grant, "clinic.manage"))}><NewEntry kind={kind} categories={categories} /></TitleBar>
      <div className="sm:px-6"><Entries rows={entries.filter((e) => e.kind === kind)} mayVoid={mayVoid} /></div>
    </>
  );
}
