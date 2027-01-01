"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatClock } from "@/lib/attendance/schedule";
import type { listTimeBlocks } from "@/lib/dal/clinic/book";
import { unblockManyAction } from "../actions";
import type { Failure } from "../result";
import { Records, Tick } from "../../_ui/lists";
import { Dialog, Refusal } from "../../_ui/parts";
import { danger, neutral, plain } from "../../_ui/styles";
import { duration, longDay } from "../../_ui/time";

type Block = Awaited<ReturnType<typeof listTimeBlocks>>[number];

/** Reserved time, ticked and taken off together. */
export function Blocks({ rows, mayRemove }: { rows: Block[]; mayRemove: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [picked, setPicked] = useState<string[]>([]);
  const [asking, setAsking] = useState<{ x: number; y: number } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const chosen = picked.filter((id) => rows.some((r) => r.id === id));
  const remove = () =>
    start(async () => {
      const result = await unblockManyAction(chosen);
      if (!result.ok) return setFailure(result);
      setPicked([]);
      setAsking(null);
    });
  return (
    <>
      {mayRemove && rows.length > 0 && (
        <div className="flex min-h-11 flex-wrap items-center gap-2 px-1 print:hidden">
          <button type="button" className={plain} onClick={() => setPicked(chosen.length === rows.length ? [] : rows.map((r) => r.id))}>{t(chosen.length === rows.length ? "clinic.list.pickNone" : "clinic.list.pickAll")}</button>
          {chosen.length > 0 && <button type="button" className={danger} onClick={(e) => { setFailure(null); setAsking({ x: e.clientX, y: e.clientY }); }}>{t("clinic.list.removeBlocks", { n: chosen.length })}</button>}
        </div>
      )}
      <Records
        columns={[{ label: t("clinic.list.reason") }, { label: t("common.date") }, { label: t("clinic.book.at") }, { label: t("clinic.list.length") }, { label: t("clinic.book.with") }, { label: t("clinic.list.madeBy") }]}
        rows={rows.map((r) => ({
          key: r.id,
          lead: mayRemove && <Tick checked={chosen.includes(r.id)} label={t("clinic.client.select", { name: r.description || t("clinic.book.blocked") })} onChange={(on) => setPicked(on ? [...chosen, r.id] : chosen.filter((id) => id !== r.id))} />,
          cells: [
            <span key="d">{r.description || t("clinic.book.blocked")}{r.recurring && <span className="text-muted"> · {t("clinic.ticket.recurring")}</span>}</span>, longDay(r.day, locale),
            <span key="t" className="tabular">{formatClock(r.start)}</span>, <span key="l" className="tabular">{duration(r.minutes)}</span>, r.employee ?? r.resource, r.by,
          ],
        }))}
        empty={t("clinic.list.noBlocks")}
      />
      {asking && (
        <Dialog
          title={t("clinic.list.removeBlocks", { n: chosen.length })} at={asking} onClose={() => setAsking(null)}
          footer={<><button type="button" className={neutral} onClick={() => setAsking(null)}>{t("common.cancel")}</button><button type="button" className={danger} disabled={busy} onClick={remove}>{t("clinic.list.removeConfirm")}</button></>}
        >
          <p className="mb-2 text-sm">{t("clinic.list.removeHint", { n: chosen.length })}</p>
          <Refusal failure={failure} />
        </Dialog>
      )}
    </>
  );
}
