"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/app/(clinic)/_ui/form";
import type { Recurrence } from "@/lib/clinic/scheduling";
import { blockAction } from "../actions";
import type { Failure } from "../result";
import { Ask, Check, RepeatFields, TimeSelect, usualRepeat } from "../../_ui/fields";
import { Refusal } from "../../_ui/parts";
import { primary } from "../../_ui/styles";
import type { BookingChoices, Slot } from "./shared";

/** Time nobody can be booked into: lunch, a meeting, a machine being serviced. */
export function BlockForm({ slot, choices, onSaved }: { slot: Slot; choices: BookingChoices; onSaved: () => void }) {
  const t = useTranslations();
  const step = choices.settings.slotMinutes;
  const [owner, setOwner] = useState(slot.resourceId ? `r:${slot.resourceId}` : `e:${slot.employeeId ?? choices.employees[0]?.id ?? ""}`);
  const [day, setDay] = useState(slot.day);
  const [from, setFrom] = useState(slot.minute);
  const [to, setTo] = useState(Math.min(1440, slot.minute + 60));
  const [description, setDescription] = useState("");
  const [repeat, setRepeat] = useState<Recurrence | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () =>
    start(async () => {
      const id = owner.slice(2);
      const result = await blockAction({
        employeeId: owner.startsWith("e:") ? id : null, resourceId: owner.startsWith("r:") ? id : null,
        day, startMinute: from, endMinute: to, description: description || null, recurrence: repeat,
      });
      if (result.ok) onSaved();
      else setFailure(result);
    });
  return (
    <div className="flex flex-col gap-3.5 pt-1">
      <div className="flex flex-col gap-1.5">
        <Ask icon="time">{t("clinic.book.when")}</Ask>
        <div className="flex items-center gap-3">
          <input type="date" value={day} aria-label={t("clinic.book.when")} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} className={`min-w-0 flex-1 ${inputClass}`} />
          <Check checked={repeat != null} onChange={(on) => setRepeat(on ? usualRepeat(day) : null)}>{t("clinic.book.repeat")}</Check>
        </div>
        <div className="flex items-center gap-2">
          <TimeSelect value={from} step={step} label={t("clinic.book.from")} onChange={(m) => { setFrom(m); if (to <= m) setTo(Math.min(1440, m + step)); }} />
          <span aria-hidden="true">–</span>
          <TimeSelect value={to} step={step} from={from + step} label={t("clinic.book.to")} onChange={setTo} />
        </div>
        {repeat && <RepeatFields value={repeat} onChange={setRepeat} day={day} />}
      </div>
      <div className="flex flex-col gap-1.5">
        <Ask icon="employees">{t(choices.resources.length > 0 ? "clinic.book.blockWho" : "clinic.book.which")}</Ask>
        <select value={owner} aria-label={t("clinic.book.blockWho")} onChange={(e) => setOwner(e.target.value)} className={inputClass}>
          <optgroup label={t("clinic.nav.employees")}>
            {choices.employees.map((e) => <option key={e.id} value={`e:${e.id}`}>{e.name}</option>)}
          </optgroup>
          {choices.resources.length > 0 && (
            <optgroup label={t("clinic.nav.resources")}>
              {choices.resources.map((r) => <option key={r.id} value={`r:${r.id}`}>{r.name}</option>)}
            </optgroup>
          )}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Ask icon="note">{t("clinic.book.blockWhy")}</Ask>
        <input value={description} maxLength={200} aria-label={t("clinic.book.blockWhy")} onChange={(e) => setDescription(e.target.value)} placeholder={t("clinic.book.blockWhyHint")} className={inputClass} />
      </div>
      <Refusal failure={failure} />
      <div className="mt-1 flex justify-end">
        <button type="button" className={primary} disabled={busy} onClick={save}>{t("clinic.book.schedule")}</button>
      </div>
    </div>
  );
}
