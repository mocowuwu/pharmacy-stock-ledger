"use client";

import { useEffect, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { parseClock } from "@/lib/attendance/schedule";
import { punchAction, saveTimeAction, voidTimeAction } from "../actions";
import type { Failure } from "../result";
import { Icon } from "../../_ui/icons";
import { Records } from "../../_ui/lists";
import { Dialog, Refusal } from "../../_ui/parts";
import { create, danger, neutral, primary } from "../../_ui/styles";
import { duration, shortDay } from "../../_ui/time";
import { groupBy } from "@/lib/format/group";

export function ClockCard({ since, sinceText }: { since: Date | null; sinceText: string | null }) {
  const t = useTranslations();
  const [comment, setComment] = useState("");
  const [now, setNow] = useState<number | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 30_000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, []);
  const punch = () => start(async () => { const r = await punchAction({ on: since == null, comment }); setFailure(r.ok ? null : r); if (r.ok) setComment(""); });
  return (
    <div className="border-b border-rule bg-surface px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="min-w-40">
          <p className="text-xs text-muted">{t(since ? "clinic.clock.inSince" : "clinic.clock.out", { time: sinceText ?? "" })}</p>
          <p className="tabular text-3xl">{since && now != null ? duration(Math.max(0, Math.floor((now - since.getTime()) / 60_000))) : "–"}</p>
        </div>
        {since && <div className="w-full sm:w-72"><Field label={t("clinic.clock.comment")}><input value={comment} maxLength={300} onChange={(e) => setComment(e.target.value)} className={inputClass} /></Field></div>}
        <button type="button" className={`${primary} max-sm:w-full`} disabled={busy} onClick={punch}><Icon name="time" size={18} /> {t(since ? "clinic.clock.clockOut" : "clinic.clock.clockIn")}</button>
        {failure && <div className="basis-full"><Refusal failure={failure} /></div>}
      </div>
    </div>
  );
}

type Row = { id: string; userId: string; name: string; day: string; in: string; out: string | null; minutes: number | null; comment: string | null; by: string | null; source?: "attendance" | "replaced" };

type People = Array<{ id: string; name: string }>;

export function AddHours({ people, employee, today }: { people: People; employee: string; today: string }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={create} onClick={() => setOpen(true)}><Icon name="plus" size={18} /> {t("clinic.clock.add")}</button>
      {open && <EntryDialog entry={{ userId: employee || people[0]?.id, day: today }} people={people} today={today} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Everybody's hours, one table to a person with the total under it. A row opens to be put right. */
export function Hours({ rows, people, mayEdit, today }: { rows: Row[]; people: People; mayEdit: boolean; today: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const [edit, setEdit] = useState<{ row: Row; at: { x: number; y: number } } | null>(null);
  if (rows.length === 0) return <p className="px-5 py-10 text-center text-sm text-muted italic">{t("clinic.clock.none")}</p>;
  return (
    <>
      {[...groupBy(rows, (r) => r.userId).values()].map((list) => (
        <section key={list[0].userId} className="pt-4">
          <h2 className="px-4 pb-1 text-[0.9375rem] text-accent sm:px-3">{list[0].name}</h2>
          <Records
            columns={[{ label: t("common.date") }, { label: t("clinic.clock.in") }, { label: t("clinic.clock.outAt") }, { label: t("clinic.clock.comment") }, { label: t("clinic.clock.hours"), end: true }]}
            rows={list.map((r) => ({
              key: r.id, onOpen: mayEdit && r.source !== "attendance" ? (at) => setEdit({ row: r, at }) : undefined,
              faint: r.source === "replaced",
              cells: [
                shortDay(r.day, locale), <span key="i" className="tabular">{r.in}</span>, <span key="o" className="tabular">{r.out ?? t("clinic.clock.now")}</span>,
                [r.source && t(`clinic.clock.${r.source}`), r.comment, r.by && t("clinic.clock.by", { name: r.by })].filter(Boolean).join(" · "), <span key="m" className="tabular">{r.minutes == null ? "" : duration(r.minutes)}</span>,
              ],
            }))}
            empty=""
            foot={[t("common.total"), "", "", "", <span key="t" className="tabular">{duration(list.reduce((s, r) => s + (r.source === "replaced" ? 0 : (r.minutes ?? 0)), 0))}</span>]}
          />
        </section>
      ))}
      {edit && <EntryDialog entry={edit.row} at={edit.at} people={people} today={today} onClose={() => setEdit(null)} />}
    </>
  );
}

function EntryDialog({ entry, at, people, today, onClose }: { entry: Partial<Row>; at?: { x: number; y: number }; people: People; today: string; onClose: () => void }) {
  const t = useTranslations();
  const [userId, setUserId] = useState(entry.userId ?? "");
  const [day, setDay] = useState(entry.day ?? today);
  const [from, setFrom] = useState(entry.in ?? "09:00");
  const [to, setTo] = useState(entry.id ? (entry.out ?? "") : "17:00");
  const [comment, setComment] = useState(entry.comment ?? "");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (act: () => Promise<{ ok: true } | Failure>) => start(async () => { const r = await act(); if (r.ok) onClose(); else setFailure(r); });
  const inMinute = parseClock(from);
  const outMinute = to ? parseClock(to) : null;
  return (
    <Dialog
      title={entry.id ? entry.name : t("clinic.clock.add")} at={at} onClose={onClose}
      footer={
        <>
          {entry.id && <button type="button" className={`${danger} mr-auto`} disabled={busy} onClick={() => run(() => voidTimeAction(entry.id!))}>{t("clinic.clock.remove")}</button>}
          {!entry.id && <button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button>}
          <button type="button" className={primary} disabled={busy || !userId || inMinute == null} onClick={() => run(() => saveTimeAction({ id: entry.id, userId, day, inMinute: inMinute!, outMinute, comment }))}>{t("common.save")}</button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <Field label={t("clinic.report.col.employee")}>
            <select value={userId} disabled={entry.id != null} onChange={(e) => setUserId(e.target.value)} className={inputClass}>
              {entry.id && !people.some((p) => p.id === userId) && <option value={userId}>{entry.name}</option>}
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="col-span-2"><Field label={t("common.date")}><input type="date" max={today} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className={inputClass} /></Field></div>
        <Field label={t("clinic.clock.in")}><input type="time" value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass} /></Field>
        <Field label={t("clinic.clock.outAt")} hint={t("clinic.clock.outHint")}><input type="time" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} /></Field>
        <div className="col-span-2"><Field label={t("common.notes")}><input value={comment} maxLength={300} onChange={(e) => setComment(e.target.value)} className={inputClass} /></Field></div>
        {entry.id && <p className="col-span-2 text-sm text-muted">{t("clinic.clock.keeps")}</p>}
        <div className="col-span-2"><Refusal failure={failure} /></div>
      </div>
    </Dialog>
  );
}
