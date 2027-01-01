"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { campaigns } from "@/db/schema";
import { CAMPAIGN_KINDS, MESSAGE_CHANNELS, type CampaignKind, type MessageChannel } from "@/lib/clinic/enums";
import type { Blank } from "@/lib/clinic/words";
import { previewAudienceAction, saveCampaignAction, startCampaignAction, testCampaignAction } from "../../actions";
import type { Failure } from "../../result";
import { ClientPicker } from "../../../_ui/ClientPicker";
import { CountInput, MoneyInput, Radios, TimeSelect } from "../../../_ui/fields";
import { MessageEditor, MessagePreview } from "../../../_ui/MessageEditor";
import { Dialog, Panel, Refusal, SaveBar } from "../../../_ui/parts";
import { column, neutral, outline, plain, primary } from "../../../_ui/styles";
import { TickList } from "../../../_ui/pickers";

type Row = typeof campaigns.$inferSelect;
type Choices = {
  categories: string[]; services: Array<{ id: string; name: string; category: string }>; pictures: Array<{ id: string; caption: string | null }>;
  mail: boolean; address: boolean; site: string | null; color: string;
};
type Draft = Pick<Row, "name" | "kind" | "channel" | "subject" | "body" | "audience" | "days">;
type Found = { reached: number; total: number; rows: Array<{ id: string; name: string; reason: string | null }> };
const DAYS: readonly CampaignKind[] = ["thank_you", "rebooking", "after_visit"];

export function CampaignEditor({ id, initial, presets, samples, choices, earlier, today }: {
  id: string | null; initial: Row | null; presets: Record<string, { subject: string; body: string }>; samples: string[]; choices: Choices; earlier: Array<{ id: string; name: string }>; today: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() =>
    initial
      ? { name: id ? initial.name : t("clinic.campaign.copyOf", { name: initial.name }), kind: initial.kind, channel: initial.channel, subject: initial.subject, body: initial.body, audience: initial.audience, days: initial.days }
      : { name: "", kind: "once", channel: choices.mail ? "email" : "whatsapp", ...presets.once, audience: {}, days: null });
  const [failure, setFailure] = useState<Failure | null>(null);
  const [note, setNote] = useState("");
  const [open, setOpen] = useState<"test" | "launch" | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<Draft>) => { setDraft((d) => ({ ...d, ...change })); setNote(""); };
  const setAudience = (change: Partial<Draft["audience"]>) => set({ audience: { ...draft.audience, ...change } });

  const { audience, channel } = draft;
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      const result = await previewAudienceAction(audience, channel, id);
      if (live && result.ok) setFound(result.data);
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [audience, channel, id]);

  // Changing the kind changes the words, unless somebody has already written their own.
  const setKind = (kind: CampaignKind) => {
    const untouched = draft.body === presets[draft.kind].body && draft.subject === presets[draft.kind].subject;
    set({ kind, days: DAYS.includes(kind) ? (draft.days ?? (kind === "rebooking" ? 42 : 1)) : null, ...(untouched && presets[kind]) });
  };
  const save = async () => {
    const result = await saveCampaignAction({ id, ...draft });
    if (!result.ok) { setFailure(result); return null; }
    setFailure(null);
    return result.data;
  };
  const blanks: Blank[] = ["client", "clinic", "phone", ...(draft.kind === "loyalty" ? (["points"] as const) : []), ...(choices.site ? (["link"] as const) : [])];
  const picked = audience.ids != null;
  // A line that only says what to write is not something to send anybody.
  const unwritten = samples.find((line) => draft.body.includes(line));

  return (
    <div className={column}>
      {channel === "email" && !choices.mail && <Alert tone="warning">{t("clinic.message.mailOff")}</Alert>}
      {channel === "email" && choices.mail && !choices.address && <Alert tone="warning">{t("clinic.errors.address_missing")}</Alert>}
      <Panel title={t("clinic.campaign.what")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
          <Field label={t("clinic.campaign.name")} hint={t("clinic.campaign.nameHint")}><input value={draft.name} maxLength={120} className={inputClass} onChange={(e) => set({ name: e.target.value })} /></Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t("clinic.campaign.kindLabel")} hint={t(`clinic.campaign.kindHint.${draft.kind}`)}>
              <select value={draft.kind} className={inputClass} onChange={(e) => setKind(e.target.value as CampaignKind)}>{CAMPAIGN_KINDS.map((k) => <option key={k} value={k}>{t(`clinic.campaign.kind.${k}`)}</option>)}</select>
            </Field>
            <Field label={t("clinic.campaign.channel")} hint={channel === "whatsapp" ? t("clinic.campaign.whatsappHint") : undefined}>
              <select value={channel} className={inputClass} onChange={(e) => set({ channel: e.target.value as MessageChannel })}>{MESSAGE_CHANNELS.map((c) => <option key={c} value={c}>{t(`clinic.channel.${c}`)}</option>)}</select>
            </Field>
          </div>
          {DAYS.includes(draft.kind) && (
            <Field label={t(`clinic.campaign.daysFor.${draft.kind}`)}><CountInput value={draft.days ?? 1} max={730} className="w-28" label={t(`clinic.campaign.daysFor.${draft.kind}`)} onChange={(days) => set({ days })} /></Field>
          )}
        </div>
      </Panel>
      <Panel title={t("clinic.campaign.who")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
          {draft.kind === "once" && (
            <Radios
              inline label={t("clinic.campaign.who")} value={picked ? "hand" : "filter"} onChange={(v) => set({ audience: v === "hand" ? { ids: [] } : {} })}
              options={[{ value: "filter", label: t("clinic.campaign.byFilter") }, { value: "hand", label: t("clinic.campaign.byHand") }]}
            />
          )}
          {picked ? (
            <ClientPicker value={null} canAdd={false} onChange={(c) => c && setAudience({ ids: [...new Set([...(audience.ids ?? []), c.id])] })} />
          ) : (
            <>
              <p className="text-sm text-muted">{t("clinic.campaign.filterHint")}</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                {(["visitedWithinDays", "notVisitedForDays"] as const).map((key) => (
                  <Field key={key} label={t(`clinic.campaign.${key}`)}><input type="number" min={1} max={3650} value={audience[key] ?? ""} className={`tabular ${inputClass}`} onChange={(e) => setAudience({ [key]: Number(e.target.value) > 0 ? Math.trunc(Number(e.target.value)) : undefined })} /></Field>
                ))}
                <Field label={t("clinic.campaign.minSpent")}><MoneyInput value={audience.minSpent ?? null} label={t("clinic.campaign.minSpent")} onChange={(v) => setAudience({ minSpent: v ?? undefined })} /></Field>
              </div>
              {choices.categories.length > 0 && <div><p className="mb-1.5 text-sm text-muted">{t("clinic.client.category")}</p><TickList label={t("clinic.client.category")} options={choices.categories.map((c) => ({ id: c, name: c }))} value={audience.categories ?? []} onChange={(categories) => setAudience({ categories })} /></div>}
              <details className="rounded border border-line px-3" open={(audience.serviceIds?.length ?? 0) > 0}>
                <summary className="min-h-11 cursor-pointer content-center text-sm">{t("clinic.campaign.hadService", { n: audience.serviceIds?.length ?? 0 })}</summary>
                <div className="pb-3"><TickList label={t("clinic.nav.services")} options={choices.services} value={audience.serviceIds ?? []} onChange={(serviceIds) => setAudience({ serviceIds })} /></div>
              </details>
            </>
          )}
          {found && (
            <details className="rounded bg-surface-2 px-3" open={picked}>
              <summary className="min-h-11 cursor-pointer content-center text-sm" role="status">{t("clinic.campaign.reach", { n: found.reached, total: found.total })}</summary>
              <ul className="max-h-60 divide-y divide-rule overflow-y-auto pb-2 text-sm">
                {found.rows.map((r) => (
                  <li key={r.id} className="flex min-h-10 items-center justify-between gap-3">
                    <span className={r.reason ? "text-faint" : ""}>{r.name}{r.reason && <span className="ml-2 text-xs">{t(`clinic.campaign.reason.${r.reason}`)}</span>}</span>
                    {picked && <button type="button" className={plain} onClick={() => setAudience({ ids: audience.ids!.filter((x) => x !== r.id) })}>{t("clinic.campaign.takeOut")}</button>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </Panel>
      <Panel title={t("clinic.campaign.words")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
          {!id && earlier.length > 0 && (
            <select value="" className={inputClass} aria-label={t("clinic.campaign.startFrom")} onChange={(e) => e.target.value && router.push(`/clinic/campaigns/new?from=${e.target.value}`)}>
              <option value="">{t("clinic.campaign.startFrom")}</option>
              {earlier.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          {channel === "email" && <Field label={t("clinic.message.subject")}><input value={draft.subject} maxLength={200} className={inputClass} onChange={(e) => set({ subject: e.target.value })} /></Field>}
          <MessageEditor value={draft.body} onChange={(body) => set({ body })} channel={channel} blanks={blanks} color={choices.color} pictures={choices.pictures} label={t("clinic.message.words")} rows={12} />
          {channel === "email" && choices.pictures.length === 0 && <p className="text-sm text-muted">{t("clinic.campaign.noPictures")} <Link className="text-accent underline" href="/clinic/settings/website">{t("clinic.campaign.addPictures")}</Link></p>}
          <p className="text-sm text-muted">{t("clinic.campaign.stopLine")}</p>
        </div>
      </Panel>
      <SaveBar>
        {failure && !open && <div className="w-full"><Refusal failure={failure} /></div>}
        {unwritten && <p className="w-full text-right text-sm text-muted">{t("clinic.campaign.stillToWrite", { line: unwritten })}</p>}
        <span role="status" className="mr-auto text-sm text-muted">{note}</span>
        {channel === "email" && <button type="button" className={plain} disabled={busy} onClick={() => setOpen("test")}>{t("clinic.campaign.test")}</button>}
        <button
          type="button" className={outline} disabled={busy || !draft.name.trim()}
          onClick={() => start(async () => { const saved = await save(); if (!saved) return; setNote(t("clinic.saved")); if (!id) router.replace(`/clinic/campaigns/${saved}`); })}
        >
          {t("clinic.campaign.saveDraft")}
        </button>
        <button type="button" className={primary} disabled={busy || !draft.name.trim() || !draft.body.trim() || unwritten != null} onClick={() => setOpen("launch")}>{t("clinic.campaign.next")}</button>
      </SaveBar>
      {open === "test" && <TestDialog draft={draft} onClose={() => setOpen(null)} onSent={(to) => { setOpen(null); setNote(t("clinic.campaign.testSent", { to })); }} />}
      {open === "launch" && (
        <LaunchDialog
          draft={draft} color={choices.color} reached={found?.reached ?? null} today={today} busy={busy} failure={failure} onClose={() => { setOpen(null); setFailure(null); }}
          onLaunch={(at) => start(async () => {
            const saved = await save();
            if (!saved) return;
            const result = await startCampaignAction({ id: saved, ...at });
            if (!result.ok) return setFailure(result);
            router.push(`/clinic/campaigns/${saved}`);
          })}
        />
      )}
    </div>
  );
}

function TestDialog({ draft, onClose, onSent }: { draft: Draft; onClose: () => void; onSent: (to: string) => void }) {
  const t = useTranslations();
  const [to, setTo] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <Dialog
      title={t("clinic.campaign.test")} onClose={onClose}
      footer={<><button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button><button type="button" className={primary} disabled={busy || !to.trim()} onClick={() => start(async () => { const r = await testCampaignAction({ subject: draft.subject, body: draft.body, to }); if (r.ok) onSent(to); else setFailure(r); })}>{t("clinic.message.send")}</button></>}
    >
      <div className="flex flex-col gap-3">
        <Field label={t("clinic.campaign.testTo")}><input type="email" inputMode="email" value={to} className={inputClass} onChange={(e) => setTo(e.target.value)} /></Field>
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}

/** The last look: who, what and when, before anything goes to a client. */
function LaunchDialog({ draft, color, reached, today, busy, failure, onClose, onLaunch }: {
  draft: Draft; color: string; reached: number | null; today: string; busy: boolean; failure: Failure | null; onClose: () => void; onLaunch: (at: { day?: string; minute?: number }) => void;
}) {
  const t = useTranslations();
  const [later, setLater] = useState(false);
  const [day, setDay] = useState(today);
  const [minute, setMinute] = useState(600);
  const once = draft.kind === "once";
  return (
    <Dialog
      title={t("clinic.campaign.review")} onClose={onClose} wide
      headerAction={<button type="button" className={primary} disabled={busy || (once && reached === 0)} onClick={() => onLaunch(once && later ? { day, minute } : {})}>{t(once ? (later ? "clinic.campaign.schedule" : "clinic.campaign.sendNow") : "clinic.campaign.switchOn")}</button>}
    >
      <div className="flex flex-col gap-4 px-4 py-4 text-sm sm:px-5">
        <p>{once ? t("clinic.campaign.willReach", { n: reached ?? 0 }) : t("clinic.campaign.willRepeat")}</p>
        {once && (
          <div>
            <Radios label={t("clinic.campaign.kindLabel")} value={later ? "later" : "now"} onChange={(v) => setLater(v === "later")} options={[{ value: "now", label: t("clinic.campaign.now") }, { value: "later", label: t("clinic.campaign.later") }]} />
            {later && <span className="flex flex-wrap gap-2"><input type="date" min={today} value={day} aria-label={t("common.date")} className={`${inputClass} w-auto`} onChange={(e) => setDay(e.target.value)} /><TimeSelect value={minute} step={30} to={1410} className="w-28" label={t("clinic.campaign.time")} onChange={setMinute} /></span>}
          </div>
        )}
        {draft.channel === "whatsapp" && <Alert tone="notice">{t("clinic.campaign.whatsappHint")}</Alert>}
        {draft.channel === "email" && <p><span className="text-muted">{t("clinic.message.subject")}: </span>{draft.subject}</p>}
        <MessagePreview body={draft.body} channel={draft.channel} color={color} />
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
