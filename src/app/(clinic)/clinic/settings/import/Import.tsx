"use client";

import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { PrintButton } from "@/components/PrintButton";
import type { DateOrder, DuplicateRule, ImportKind, ImportOutcome, Mapping } from "@/lib/clinic/import";
import type { readImport } from "@/lib/dal/clinic/import";
import { checkImportAction, readImportAction, runImportAction } from "../../actions";
import type { Failure, Result } from "../../result";
import { Icon } from "../../../_ui/icons";
import { Panel, Refusal } from "../../../_ui/parts";
import { outline, primary, plain } from "../../../_ui/styles";

type Kind = { key: ImportKind; fields: string[]; required: string[][]; rules: readonly DuplicateRule[] };
type Read = Awaited<ReturnType<typeof readImport>>;
const DATES: DateOrder[] = ["ymd", "dmy", "mdy"];
/** Which fields hold dates, so the question about them is asked only when it matters. */
const DAYS = ["birthday", "day", "hiredOn"];

/** Choose a file, say which column is what, look at what would happen, then do it. */
export function Import({ kinds }: { kinds: Kind[] }) {
  const t = useTranslations();
  const [kind, setKind] = useState<Kind>(kinds[0]);
  const [file, setFile] = useState<File | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [rule, setRule] = useState<DuplicateRule>("skip");
  const [dates, setDates] = useState<DateOrder | "">("");
  const [check, setCheck] = useState<ImportOutcome | null>(null);
  const [done, setDone] = useState<ImportOutcome | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const reset = () => { setFile(null); setRead(null); setMapping({}); setCheck(null); setDone(null); setFailure(null); setDates(""); if (input.current) input.current.value = ""; };
  const pick = (chosen: File) => start(async () => {
    const body = new FormData();
    body.set("kind", kind.key);
    body.set("file", chosen);
    const r = await readImportAction(body);
    if (!r.ok) { reset(); setFailure(r); return; }
    setFile(chosen); setRead(r.data); setMapping(r.data.mapping); setCheck(null); setDone(null); setFailure(null);
  });
  const hasDays = DAYS.some((field) => mapping[field] !== undefined);
  const ready = read != null && kind.required.every((group) => group.some((field) => mapping[field] !== undefined)) && (!hasDays || dates !== "");
  const send = (action: (body: FormData) => Promise<Result<ImportOutcome>>, then: (outcome: ImportOutcome) => void) => start(async () => {
    const body = new FormData();
    body.set("options", JSON.stringify({ kind: kind.key, mapping, rule, dates: dates || "ymd" }));
    body.set("file", file!);
    const r = await action(body);
    if (r.ok) { then(r.data); setFailure(null); } else setFailure(r);
  });
  const change = (run: () => void) => { run(); setCheck(null); };

  if (done) {
    return (
      <Panel title={t("clinic.import.done")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
          <Outcome outcome={done} past />
          {done.accounts.length > 0 && (
            <>
              <Alert tone="warning">{t("clinic.import.passwords")}</Alert>
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-rule"><th className="py-2 pr-3 font-semibold">{t("clinic.import.field.fullName")}</th><th className="py-2 pr-3 font-semibold">{t("clinic.import.field.username")}</th><th className="py-2 font-semibold">{t("clinic.import.password")}</th></tr></thead>
                <tbody className="divide-y divide-rule">{done.accounts.map((a) => <tr key={a.username}><td className="py-2 pr-3">{a.name}</td><td className="py-2 pr-3 font-mono">{a.username}</td><td className="py-2 font-mono">{a.password}</td></tr>)}</tbody>
              </table>
              <div className="print:hidden"><PrintButton label={t("clinic.book.print")} /></div>
            </>
          )}
          <button type="button" className={`${outline} self-start print:hidden`} onClick={reset}>{t("clinic.import.another")}</button>
        </div>
      </Panel>
    );
  }
  return (
    <Panel title={t("clinic.settings.item.import")}>
      <div className="flex flex-col gap-5 px-5 pt-1 pb-5">
        <p className="text-sm text-muted">{t("clinic.import.intro")}</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("clinic.import.what")}>
            <select value={kind.key} onChange={(e) => { reset(); setRule("skip"); setKind(kinds.find((k) => k.key === e.target.value)!); }} className={inputClass}>
              {kinds.map((k) => <option key={k.key} value={k.key}>{t(`clinic.import.kind.${k.key}`)}</option>)}
            </select>
          </Field>
          <div>
            <span className="mb-1 block text-xs text-muted">{t("clinic.import.file")}</span>
            <label className={`${outline} w-full cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-accent`}>
              <Icon name="import" size={18} /> <span className="truncate">{busy && !read ? t("clinic.import.reading") : (file?.name ?? t("clinic.import.choose"))}</span>
              <input ref={input} type="file" accept=".csv,.tsv,.txt,.xlsx" disabled={busy} className="sr-only" onChange={(e) => { const chosen = e.target.files?.[0]; if (chosen) pick(chosen); }} />
            </label>
          </div>
        </div>
        <p className="text-sm text-muted">{t(`clinic.import.about.${kind.key}`)}</p>
        {read && (
          <>
            <fieldset>
              <legend className="text-sm font-semibold">{t("clinic.import.columns", { count: read.count })}</legend>
              <p className="mb-2 text-sm text-muted">{t("clinic.import.columnsHint")}</p>
              <ul className="divide-y divide-rule rounded-sm border border-line">
                {kind.fields.map((field) => {
                  const at = mapping[field];
                  const group = kind.required.find((g) => g.includes(field));
                  const needed = group && !group.some((f) => mapping[f] !== undefined);
                  return (
                    <li key={field} className="grid grid-cols-1 items-center gap-x-3 gap-y-1 px-3 py-2 text-sm sm:grid-cols-[11rem_1fr_1fr]">
                      <label htmlFor={`map-${field}`} className="font-medium">{t(`clinic.import.field.${field}`)}{group && <span className={needed ? "text-critical" : "text-muted"}> *</span>}</label>
                      <select id={`map-${field}`} value={at ?? ""} onChange={(e) => change(() => { const next = { ...mapping }; if (e.target.value === "") delete next[field]; else next[field] = Number(e.target.value); setMapping(next); })} className={`w-full ${inputBase}`}>
                        <option value="">{t("clinic.import.leaveOut")}</option>
                        {read.header.map((h, i) => <option key={i} value={i}>{h || t("clinic.import.column", { n: i + 1 })}</option>)}
                      </select>
                      <span className="truncate text-muted">{at === undefined ? "" : read.sample.map((row) => row[at]).filter(Boolean).join(" · ")}</span>
                    </li>
                  );
                })}
              </ul>
              {kind.required.some((g) => g.length > 1) && <p className="mt-1.5 text-xs text-muted">{t("clinic.import.either")}</p>}
            </fieldset>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={t("clinic.import.duplicates")} hint={t(`clinic.import.match.${kind.key}`)}>
                <select value={rule} onChange={(e) => change(() => setRule(e.target.value as DuplicateRule))} className={inputClass}>{kind.rules.map((r) => <option key={r} value={r}>{t(`clinic.import.rule.${r}`)}</option>)}</select>
              </Field>
              {hasDays && (
                <Field label={t("clinic.import.dates")} hint={t("clinic.import.datesHint")} required>
                  <select value={dates} onChange={(e) => change(() => setDates(e.target.value as DateOrder))} className={inputClass}>
                    <option value="" disabled>{t("clinic.import.chooseDates")}</option>
                    {DATES.map((d) => <option key={d} value={d}>{t(`clinic.import.order.${d}`)}</option>)}
                  </select>
                </Field>
              )}
            </div>
            {check && <Outcome outcome={check} />}
          </>
        )}
        <Refusal failure={failure} />
        {read && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" className={`${plain} mr-auto`} onClick={reset}>{t("common.cancel")}</button>
            <button type="button" className={check ? outline : primary} disabled={busy || !ready} onClick={() => send(checkImportAction, setCheck)}>{t(busy ? "clinic.import.working" : "clinic.import.check")}</button>
            {check && check.added + check.updated > 0 && <button type="button" className={primary} disabled={busy || !ready} onClick={() => send(runImportAction, setDone)}>{t("clinic.import.run", { count: check.added + check.updated })}</button>}
          </div>
        )}
      </div>
    </Panel>
  );
}

const SHOWN = 50;
function Outcome({ outcome, past = false }: { outcome: ImportOutcome; past?: boolean }) {
  const t = useTranslations();
  const counts = [["added", outcome.added], ["updated", outcome.updated], ["skipped", outcome.skipped], ["left", outcome.errors.length]] as const;
  return (
    <div role="status" className="flex flex-col gap-3">
      <p className="text-sm font-medium">{t(past ? "clinic.import.happened" : "clinic.import.would")}</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {counts.map(([key, n]) => <div key={key} className="rounded-sm border border-line px-3 py-2"><dt className="text-xs text-muted">{t(`clinic.import.count.${key}`)}</dt><dd className={`tabular text-lg font-semibold ${key === "left" && n > 0 ? "text-critical" : ""}`}>{n}</dd></div>)}
      </dl>
      {outcome.errors.length > 0 && (
        <ul className="max-h-64 divide-y divide-rule overflow-y-auto rounded-sm border border-line text-sm">
          {outcome.errors.slice(0, SHOWN).map((e) => <li key={e.row} className="flex gap-3 px-3 py-2"><span className="tabular w-16 shrink-0 text-muted">{t("clinic.import.row", { n: e.row })}</span><span>{t(`clinic.errors.${e.code}`, e.detail)}</span></li>)}
          {outcome.errors.length > SHOWN && <li className="px-3 py-2 text-muted">{t("clinic.import.moreErrors", { count: outcome.errors.length - SHOWN })}</li>}
        </ul>
      )}
    </div>
  );
}
