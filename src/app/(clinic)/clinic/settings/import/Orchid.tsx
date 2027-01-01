"use client";

import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { PrintButton } from "@/components/PrintButton";
import { Alert } from "@/app/(clinic)/_ui/form";
import type { OrchidOutcome, OrchidOwed, OrchidPart } from "@/lib/clinic/orchid/import";
import type { readOrchidBackup } from "@/lib/dal/clinic/import";
import { checkOrchidAction, readOrchidAction, runOrchidAction } from "../../actions";
import type { Failure, Result } from "../../result";
import { Icon } from "../../../_ui/icons";
import { Panel, Refusal } from "../../../_ui/parts";
import { outline, plain, primary } from "../../../_ui/styles";

type Read = Awaited<ReturnType<typeof readOrchidBackup>>;
const SHOWN = 50;

/** Choose the backup, see what would happen, then do it. */
export function Orchid() {
  const t = useTranslations();
  const [file, setFile] = useState<File | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const [parts, setParts] = useState<OrchidPart[]>([]);
  const [check, setCheck] = useState<OrchidOutcome | null>(null);
  const [done, setDone] = useState<OrchidOutcome | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const reset = () => { setFile(null); setRead(null); setCheck(null); setDone(null); setFailure(null); if (input.current) input.current.value = ""; };
  const pick = (chosen: File) => start(async () => {
    const body = new FormData();
    body.set("file", chosen);
    const r = await readOrchidAction(body);
    if (!r.ok) { reset(); setFailure(r); return; }
    setFile(chosen); setRead(r.data); setParts(r.data.parts.map((p) => p.part)); setCheck(null); setDone(null); setFailure(null);
  });
  const send = (action: (body: FormData) => Promise<Result<OrchidOutcome>>, then: (outcome: OrchidOutcome) => void) => start(async () => {
    const body = new FormData();
    body.set("parts", JSON.stringify(parts));
    body.set("file", file!);
    const r = await action(body);
    if (r.ok) { then(r.data); setFailure(null); } else setFailure(r);
  });

  /** A spreadsheet runs a cell that starts like a formula, so those are made text. */
  const download = (rows: OrchidOwed[]) => {
    const cell = (v: string | number) => `"${String(v).replace(/^([=+\-@])/u, "'$1").replace(/"/gu, '""')}"`;
    const head = [t("clinic.import.field.clientNumber"), t("clinic.import.field.name"), t("clinic.import.field.phone"), t("clinic.orchid.owes"), t("clinic.orchid.credit"), t("clinic.orchid.prepaid")];
    const csv = [head, ...rows.map((r) => [r.clientNumber, r.name, r.phone, r.owes, r.credit, r.prepaid])].map((row) => row.map(cell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv" }));
    Object.assign(document.createElement("a"), { href: url, download: "orchid-balances.csv" }).click();
    URL.revokeObjectURL(url);
  };

  const outcome = done ?? check;
  return (
    <Panel title={t("clinic.orchid.title")}>
      <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
        <p className="text-sm text-muted">{t("clinic.orchid.intro")}</p>
        <label className={`${outline} cursor-pointer self-start print:hidden has-focus-visible:outline-2 has-focus-visible:outline-accent`}>
          <Icon name="import" size={18} /> <span className="truncate">{busy && !read ? t("clinic.import.reading") : (file?.name ?? t("clinic.orchid.choose"))}</span>
          <input ref={input} type="file" accept=".zip" disabled={busy} className="sr-only" onChange={(e) => { const chosen = e.target.files?.[0]; if (chosen) pick(chosen); }} />
        </label>
        {read && !done && (
          <fieldset>
            <legend className="mb-1 text-sm font-semibold">{t("clinic.orchid.what")}</legend>
            {read.parts.map(({ part, count }) => (
              <label key={part} className="flex min-h-11 items-center gap-3 text-sm">
                <input type="checkbox" className="size-4" checked={parts.includes(part)} disabled={busy} onChange={(e) => { setParts(e.target.checked ? [...parts, part] : parts.filter((p) => p !== part)); setCheck(null); }} />
                <span>{t(`clinic.orchid.part.${part}`)}</span><span className="tabular text-muted">{count}</span>
              </label>
            ))}
            <p className="mt-2 text-sm text-muted">{t("clinic.orchid.about")}</p>
          </fieldset>
        )}
        {read && read.owed.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
            <p className="text-sm">{t("clinic.orchid.owed", { count: read.owed.length })}</p>
            <button type="button" className={outline} onClick={() => download(read.owed)}>{t("clinic.orchid.download")}</button>
          </div>
        )}
        {outcome && (
          <div role="status" className="flex flex-col gap-3">
            <p className="text-sm font-medium">{t(done ? "clinic.import.happened" : "clinic.import.would")}</p>
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-rule"><th className="py-2 pr-3" /><th className="py-2 pr-3 font-semibold">{t("clinic.import.count.added")}</th><th className="py-2 pr-3 font-semibold">{t("clinic.import.count.skipped")}</th><th className="py-2 font-semibold">{t("clinic.orchid.left")}</th></tr></thead>
              <tbody className="divide-y divide-rule">{outcome.parts.map((p) => <tr key={p.part}><td className="py-2 pr-3">{t(`clinic.orchid.part.${p.part}`)}</td><td className="tabular py-2 pr-3">{p.added}</td><td className="tabular py-2 pr-3">{p.skipped}</td><td className={`tabular py-2 ${p.left ? "text-critical" : ""}`}>{p.left}</td></tr>)}</tbody>
            </table>
            {outcome.left.length > 0 && (
              <ul className="max-h-64 divide-y divide-rule overflow-y-auto rounded-sm border border-line text-sm">
                {outcome.left.slice(0, SHOWN).map((l, i) => <li key={i} className="px-3 py-2">{l.what}: <span className="text-muted">{t(`clinic.errors.${l.code}`)}</span></li>)}
                {outcome.left.length > SHOWN && <li className="px-3 py-2 text-muted">{t("clinic.import.moreErrors", { count: outcome.left.length - SHOWN })}</li>}
              </ul>
            )}
          </div>
        )}
        {done && done.accounts.length > 0 && (
          <>
            <Alert tone="warning">{t("clinic.import.passwords")}</Alert>
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-rule"><th className="py-2 pr-3 font-semibold">{t("clinic.import.field.fullName")}</th><th className="py-2 pr-3 font-semibold">{t("clinic.import.field.username")}</th><th className="py-2 font-semibold">{t("clinic.import.password")}</th></tr></thead>
              <tbody className="divide-y divide-rule">{done.accounts.map((a) => <tr key={a.username}><td className="py-2 pr-3">{a.name}</td><td className="py-2 pr-3 font-mono">{a.username}</td><td className="py-2 font-mono">{a.password}</td></tr>)}</tbody>
            </table>
            <div className="print:hidden"><PrintButton label={t("clinic.book.print")} /></div>
          </>
        )}
        <Refusal failure={failure} />
        {read && (
          <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
            <button type="button" className={`${plain} mr-auto`} onClick={reset}>{t(done ? "clinic.import.another" : "common.cancel")}</button>
            {!done && <button type="button" className={check ? outline : primary} disabled={busy || parts.length === 0} onClick={() => send(checkOrchidAction, setCheck)}>{t(busy ? "clinic.import.working" : "clinic.import.check")}</button>}
            {!done && check && <button type="button" className={primary} disabled={busy} onClick={() => send(runOrchidAction, setDone)}>{t("clinic.orchid.run")}</button>}
          </div>
        )}
      </div>
    </Panel>
  );
}
