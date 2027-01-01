import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Alert } from "@/app/(clinic)/_ui/form";
import { CAMPAIGN_KINDS } from "@/lib/clinic/enums";
import { translator, wordsFor } from "@/lib/clinic/messages";
import { ClinicError } from "@/lib/dal/clinic/book";
import { campaignChoices, campaignMessages, listCampaigns, readCampaign } from "@/lib/dal/clinic/messages";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime, today } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { MessagePreview } from "../../../_ui/MessageEditor";
import { Records } from "../../../_ui/lists";
import { Panel, RecordBar } from "../../../_ui/parts";
import { column, outline } from "../../../_ui/styles";
import { CampaignTag } from "../CampaignTag";
import { CampaignEditor } from "./CampaignEditor";
import { StopCampaign } from "./StopCampaign";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.campaigns") };
}

/** One campaign: the editor while it is a draft, what it did once it is not. `new?from=` starts from an old one's words. */
export default async function CampaignPage({ params, searchParams }: PageProps<"/clinic/campaigns/[id]">) {
  await requirePermission("clinic.marketing");
  const { id } = await params;
  const from = (await searchParams).from;
  const settings = await getSettings();
  const [t, locale] = [await getTranslations(), (await getLocale()) as "id" | "en"];
  const wanted = id === "new" ? (typeof from === "string" && isUuid(from) ? from : null) : id;
  if (id !== "new" && !isUuid(id)) notFound();
  const row = wanted ? await readCampaign(wanted).catch((error) => { if (error instanceof ClinicError) return null; throw error; }) : null;
  if (id !== "new" && !row) notFound();
  const choices = await campaignChoices(id === "new" ? null : id);

  if (id === "new" || row?.status === "draft") {
    const words = translator(settings.receiptLocale as "id" | "en");
    const presets = Object.fromEntries(CAMPAIGN_KINDS.map((k) => [k, wordsFor(words, `campaign.${k}`, { subject: null, body: null })]));
    // The lines that only say what to write, in whichever language the draft was begun.
    const samples = (["id", "en"] as const).flatMap((l) => (["once", "after_visit"] as const).map((k) => translator(l)(`clinic.campaign.toWrite.${k}`)));
    const earlier = (await listCampaigns()).filter((c) => c.id !== id).slice(0, 30).map((c) => ({ id: c.id, name: c.name }));
    return (
      <>
        <RecordBar over={row && id !== "new" ? t("clinic.campaign.status.draft") : undefined} title={row && id !== "new" ? row.name : t("clinic.campaign.new")} close="/clinic/campaigns" />
        <CampaignEditor key={row?.id ?? "new"} id={id === "new" ? null : id} initial={row} presets={presets} samples={samples} choices={choices} earlier={earlier} today={today()} />
      </>
    );
  }
  const sent = await campaignMessages(id);
  const c = row!;
  const waiting = sent.some((m) => m.status === "queued");
  return (
    <>
      <RecordBar over={t(`clinic.campaign.kind.${c.kind}`)} title={c.name} close="/clinic/campaigns">
        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          <CampaignTag status={c.status} />
          {(c.status === "scheduled" || c.status === "active" || (c.status === "done" && waiting)) && <StopCampaign id={c.id} />}
          <Link className={outline} href={`/clinic/campaigns/new?from=${c.id}`}>{t("clinic.campaign.useAgain")}</Link>
        </div>
      </RecordBar>
      <div className={column}>
        {c.channel === "whatsapp" && waiting && <Alert tone="notice">{t("clinic.campaign.whatsappWaits")} <Link className="text-accent underline" href="/clinic/messages">{t("clinic.nav.messages")}</Link></Alert>}
        <Panel title={t("clinic.campaign.words")}>
          <div className="flex flex-col gap-3 px-5 pt-1 pb-5 text-sm">
            {c.sendAt && <p className="tabular text-muted">{t(c.kind === "once" ? "clinic.campaign.sendsAt" : "clinic.campaign.runsFrom", { when: formatDateTime(c.sendAt, locale) })}</p>}
            {c.channel === "email" && <p><span className="text-muted">{t("clinic.message.subject")}: </span>{c.subject}</p>}
            <MessagePreview body={c.body} channel={c.channel} color={choices.color} />
          </div>
        </Panel>
        <Panel title={t("clinic.campaign.recipients", { n: sent.length })}>
          <div className="px-2 pb-2">
            <Records
              columns={[{ label: t("clinic.client.one") }, { label: t("clinic.message.address") }, { label: t("common.status") }, { label: t("clinic.message.wentOut") }]}
              rows={sent.map((m) => ({
                key: m.id, href: m.clientId ? `/clinic/clients/${m.clientId}` : undefined,
                cells: [
                  m.client ?? m.recipient, <span key="r" className="tabular break-all">{m.recipient}</span>, <span key="s" className={m.status === "failed" ? "text-critical" : ""}>{t(`clinic.message.status.${m.status}`)}</span>,
                  m.sentAt && <span key="w" className="tabular">{formatDateTime(m.sentAt, locale)}</span>,
                ],
              }))}
              empty={t("clinic.campaign.nobodyYet")}
            />
          </div>
        </Panel>
      </div>
    </>
  );
}
