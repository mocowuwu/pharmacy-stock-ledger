import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { moduleFlags } from "@/lib/catalogue/modules";
import { requireSession } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { guidesFor } from "@/lib/tutorials/guides";
import { Alert } from "../../../_ui/form";
import { Icon } from "../../../_ui/icons";
import { Panel, RecordBar } from "../../../_ui/parts";
import { column, outline } from "../../../_ui/styles";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.guides") };
}

/** One guide, as numbered steps. One this account is not offered is a 404, not a lecture on a screen it cannot open. */
export default async function GuidePage({ params }: PageProps<"/clinic/guides/[guide]">) {
  const session = await requireSession();
  const t = await getTranslations();
  const { guide: key } = await params;
  const guides = guidesFor({ grant: session.grant, flags: moduleFlags(await getSettings()), several: session.branches.length > 1 });
  const at = guides.findIndex((g) => g.key === key);
  if (at === -1) notFound();
  const [guide, next] = [guides[at], guides[at + 1]];
  const base = `guides.items.${guide.key}`;
  return (
    <>
      <RecordBar over={t("clinic.nav.guides")} title={t(`${base}.title`)} close="/clinic/guides">
        {guide.opens && <Link href={guide.opens} className={outline}>{t("guides.open")}</Link>}
      </RecordBar>
      <div className={column}>
        <p className="text-sm">{t(`${base}.summary`)}</p>
        {guide.sections.length > 2 && (
          <nav aria-label={t("guides.contents")}>
            <ul className="flex flex-wrap gap-x-5 text-sm">
              {guide.sections.map((s) => <li key={s.id}><a href={`#${s.id}`} className="inline-flex min-h-11 items-center text-accent hover:underline pointer-fine:min-h-7">{t(`${base}.sections.${s.id}.title`)}</a></li>)}
            </ul>
          </nav>
        )}
        {guide.sections.map((s) => (
          <div key={s.id} id={s.id} className="scroll-mt-32">
            <Panel title={t(`${base}.sections.${s.id}.title`)}>
              <ol className="flex list-decimal flex-col gap-2 pr-5 pb-4 pl-10 text-sm">
                {/* Numbered keys, not a list: the catalogues are trees of strings. They come in order. */}
                {Object.values(t.raw(`${base}.sections.${s.id}.steps`) as Record<string, string>).map((step, i) => <li key={i}>{step}</li>)}
              </ol>
              {(s.tip || s.warn) && (
                <div className="flex flex-col gap-2 px-5 pb-5">
                  {s.tip && <Alert tone="notice"><b>{t("guides.tip")}:</b> {t(`${base}.sections.${s.id}.tip`)}</Alert>}
                  {s.warn && <Alert tone="warning"><b>{t("guides.careful")}:</b> {t(`${base}.sections.${s.id}.warn`)}</Alert>}
                </div>
              )}
            </Panel>
          </div>
        ))}
        {next && (
          <Link href={`/clinic/guides/${next.key}`} className="flex min-h-14 items-center gap-3 rounded border border-line bg-surface px-5 py-2.5 text-sm hover:bg-surface-2">
            <span className="min-w-0 flex-1"><span className="block text-xs text-muted">{t("guides.next")}</span><span className="font-medium">{t(`guides.items.${next.key}.title`)}</span></span>
            <Icon name="right" size={16} className="text-muted" />
          </Link>
        )}
      </div>
    </>
  );
}
