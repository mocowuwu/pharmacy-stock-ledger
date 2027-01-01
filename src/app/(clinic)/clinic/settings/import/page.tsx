import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { IMPORT_KINDS, importFields, REQUIRED, RULES_FOR } from "@/lib/clinic/import";
import { readSeparation } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { Panel } from "../../../_ui/parts";
import { outline } from "../../../_ui/styles";
import { Import } from "./Import";
import { Orchid } from "./Orchid";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.import") };
}

export default async function ImportPage() {
  const session = await requirePermission("clinic.manage");
  const t = await getTranslations();
  const { on: separate } = await readSeparation();
  const kinds = IMPORT_KINDS.filter((kind) => kind !== "employees" || can(session.grant, "users.manage"));
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
        {/* Which location it lands in is the one thing nobody can put right afterwards. */}
        {session.branches.length > 1 && <p className="rounded border border-line bg-surface px-5 py-3 text-sm print:hidden">{separate ? t("clinic.import.intoSeparate", { name: session.branch.name }) : t("clinic.import.intoShared")}</p>}
        <Import kinds={kinds.map((key) => ({ key, fields: importFields(key), required: REQUIRED[key], rules: RULES_FOR[key] }))} />
        <Orchid />
        {can(session.grant, "clinic.clients") && (
          <Panel title={t("clinic.export.title")} className="print:hidden">
            <div className="px-5 pt-1 pb-5">
              <p className="mb-3 text-sm text-muted">{t("clinic.export.intro")}</p>
              <div className="flex flex-wrap gap-2">{kinds.map((kind) => <a key={kind} href={`/clinic/settings/import/export?kind=${kind}`} download className={outline}>{t(`clinic.import.kind.${kind}`)}</a>)}</div>
            </div>
          </Panel>
        )}
        {can(session.grant, "items.import") && (
          <Panel title={t("clinic.nav.products")} className="print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-1 pb-5">
              <p className="min-w-0 flex-1 basis-64 text-sm text-muted">{t("clinic.import.products")}</p>
              <Link href="/clinic/products/import" className={outline}>{t("clinic.import.productsOpen")}</Link>
            </div>
          </Panel>
        )}
    </>
  );
}
