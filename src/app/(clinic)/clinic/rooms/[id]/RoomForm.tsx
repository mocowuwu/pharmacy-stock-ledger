"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { RESOURCE_KINDS, type WeekHours } from "@/lib/clinic/enums";
import { archiveAction, saveResourceAction } from "../../actions";
import type { Failure } from "../../result";
import { CountInput, WeekHoursField, YesNo } from "../../../_ui/fields";
import { Panel, Refusal, SaveBar } from "../../../_ui/parts";
import { danger, outline, primary } from "../../../_ui/styles";

type Room = { id: string | null; name: string; kind: (typeof RESOURCE_KINDS)[number]; category: string | null; hours: WeekHours | null; sortOrder: number; branchId: string | null };
const NEW: Room = { id: null, name: "", kind: "room", category: null, hours: null, sortOrder: 0, branchId: null };
const OPEN: WeekHours = Object.fromEntries([1, 2, 3, 4, 5, 6].map((d) => [String(d), { start: 540, end: 1020 }]));

export function RoomForm({ initial, archived, categories, branches }: { initial: (Room & { id: string }) | null; archived: boolean; categories: string[]; branches: Array<{ id: string; name: string }> }) {
  const t = useTranslations();
  const router = useRouter();
  const [room, setRoom] = useState<Room>(initial ?? NEW);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<Room>) => setRoom({ ...room, ...change });
  const run = (work: () => Promise<{ ok: true } | Failure>) => start(async () => { const r = await work(); if (r.ok) router.push("/clinic/rooms"); else setFailure(r); });
  return (
    <>
      <Panel title={t("clinic.client.basic")}>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-3">
          <Field label={t("common.name")} required><input value={room.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} className={inputClass} /></Field>
          <Field label={t("clinic.room.kindLabel")}><select value={room.kind} onChange={(e) => set({ kind: e.target.value as Room["kind"] })} className={inputClass}>{RESOURCE_KINDS.map((k) => <option key={k} value={k}>{t(`clinic.room.kind.${k}`)}</option>)}</select></Field>
          <Field label={t("clinic.room.category")}><input value={room.category ?? ""} maxLength={80} list="room-categories" onChange={(e) => set({ category: e.target.value || null })} className={inputClass} /></Field>
          <datalist id="room-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          {branches.length > 0 && (
            <Field label={t("clinic.branch.one")}>
              <select value={room.branchId ?? ""} onChange={(e) => set({ branchId: e.target.value || null })} className={inputClass}>
                <option value="">{t("clinic.branch.any")}</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
          )}
          <Field label={t("clinic.room.order")} hint={t("clinic.room.orderHint")}><CountInput value={room.sortOrder} max={9999} label={t("clinic.room.order")} onChange={(sortOrder) => set({ sortOrder })} /></Field>
        </div>
      </Panel>
      <Panel title={t("clinic.room.available")}>
        <div className="px-5 pb-5">
          <YesNo on={room.hours != null} onChange={(on) => set({ hours: on ? OPEN : null })}>{t("clinic.room.hours")}</YesNo>
          {room.hours && <div className="mt-2"><WeekHoursField value={room.hours} onChange={(hours) => set({ hours })} /></div>}
        </div>
      </Panel>
      <p className="text-sm text-muted">{t("clinic.room.linkHint")}</p>
      <Refusal failure={failure} />
      <SaveBar>
        {initial && <button type="button" className={archived ? outline : danger} disabled={busy} onClick={() => run(() => archiveAction("resource", initial.id, !archived))}>{t(archived ? "clinic.client.restore" : "clinic.catalogue.archive")}</button>}
        <button type="button" className={primary} disabled={busy || !room.name.trim()} onClick={() => run(() => saveResourceAction(room))}>{t("common.save")}</button>
      </SaveBar>
    </>
  );
}
