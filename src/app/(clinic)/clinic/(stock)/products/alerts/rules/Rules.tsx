"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { AlertRules, ConfigurableAlert, Thresholds } from "@/lib/alerts/rules";
import { saveAlertRulesAction } from "../../../../stock-actions";
import { Radios, Switch } from "../../../../../_ui/fields";
import { Alert, inputBase } from "../../../../../_ui/form";
import { SaveLine } from "../../../../../_ui/OptionForm";
import { Panel } from "../../../../../_ui/parts";

const FILL = { warning: "bg-warning", notice: "bg-notice" } as const;

/**
 * The four rules somebody may set, a card each. The strip at the top redraws as
 * numbers are typed: a band that swallows the next one shows at once that a
 * window was set too wide. The server checks the same thing on save.
 */
export function Rules({ thresholds, rules }: { thresholds: Thresholds; rules: AlertRules }) {
  const t = useTranslations("alertRules");
  const tType = useTranslations("alertType");
  const tLevel = useTranslations("alertSeverity");
  const [values, setValues] = useState(thresholds);
  const [state, setState] = useState(rules);
  const [dirty, setDirty] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const setRule = (type: ConfigurableAlert, change: Partial<AlertRules[ConfigurableAlert]>) => { setDirty(true); setState({ ...state, [type]: { ...state[type], ...change } }); };
  const number = (before: string, field: keyof Thresholds, after: string, hint?: string) => (
    <div>
      <label className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {before}
        <input
          inputMode="numeric" value={values[field]} aria-label={t(`field.${field}`)} className={`${inputBase} tabular w-20 text-right`}
          onChange={(e) => { setDirty(true); setValues({ ...values, [field]: Number(e.target.value.replace(/\D/gu, "").slice(0, 6) || 0) }); }}
        />
        <span className="text-muted">{after}</span>
      </label>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );

  // Who speaks for a batch, by the days it has left.
  const bands: Array<{ key: string; from: number; to: number; label: string; fill: string; faint?: boolean }> = [];
  let edge = 0;
  const band = (type: ConfigurableAlert, to: number, label: string, faint?: boolean) => {
    if (!state[type].enabled || to <= edge) return;
    bands.push({ key: type, from: edge, to, label, fill: FILL[state[type].severity], faint });
    edge = to;
  };
  band("expiring_urgent", values.expiringUrgentDays, tType("expiring_urgent"));
  band("expiring_notice", values.expiringNoticeDays, tType("expiring_notice"));
  band("dead_stock", values.deadStockExpiryDays, t("strip.deadIf", { days: values.deadStockNoSaleDays }), true);

  const card = (type: ConfigurableAlert, fields: React.ReactNode) => (
    <Panel key={type} title={tType(type)} actions={<Switch on={state[type].enabled} onChange={(enabled) => setRule(type, { enabled })}><span className="sr-only">{tType(type)}</span></Switch>}>
      <div className="flex flex-col gap-3 px-5 pt-1 pb-4">
        <p className="text-sm text-muted">{t(`rule.${type}`)}</p>
        {/* Its numbers are kept while it is off, so switching it back on brings them back. */}
        {state[type].enabled ? (
          <>
            {fields}
            <Radios
              label={t("level")} inline value={state[type].severity} onChange={(severity) => setRule(type, { severity })}
              options={(["warning", "notice"] as const).map((s) => ({ value: s, label: <span className="inline-flex items-center gap-2"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${FILL[s]}`} />{tLevel(s)}</span>, hint: t(`levelHint.${s}`) }))}
            />
          </>
        ) : <p className="text-sm">{t("off")}</p>}
      </div>
    </Panel>
  );
  return (
    <>
      <Panel title={t("strip.title")}>
        <div className="px-5 pt-1 pb-5 text-sm">
          <p className="text-muted">{t(bands.length > 0 ? "strip.note" : "strip.none")}</p>
          {bands.length > 0 && (
            <>
              <div aria-hidden="true" className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full">{bands.map((b) => <span key={b.key} className={`${b.fill} ${b.faint ? "opacity-45" : ""}`} style={{ width: `${((b.to - b.from) / edge) * 100}%` }} />)}</div>
              <ul className="mt-3 flex flex-col gap-1.5">
                {bands.map((b) => <li key={b.key} className="flex items-baseline gap-2"><span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${b.fill} ${b.faint ? "opacity-45" : ""}`} /><span className="tabular shrink-0 text-muted">{t("strip.range", { from: b.from === 0 ? 0 : b.from + 1, to: b.to })}</span><span>{b.label}</span></li>)}
                <li className="flex items-baseline gap-2 text-muted"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full bg-rule" /><span className="tabular shrink-0">{t("strip.beyond", { days: edge })}</span><span>{t("strip.quiet")}</span></li>
              </ul>
            </>
          )}
        </div>
      </Panel>
      {card("expiring_urgent", number(t("within"), "expiringUrgentDays", t("days")))}
      {card("expiring_notice", number(t("within"), "expiringNoticeDays", t("days")))}
      {card("low_stock", <>{number(t("defaultPoint"), "lowStockDefaultPoint", t("units"), t("defaultPointHint"))}{number(t("cover"), "lowStockCoverDays", t("days"), t("coverHint"))}</>)}
      {card("dead_stock", <>{number(t("notSoldFor"), "deadStockNoSaleDays", t("days"))}{number(t("andExpiresWithin"), "deadStockExpiryDays", t("days"))}</>)}
      {total != null && !dirty && <div role="status"><Alert tone="notice">{t("saved", { count: total })} <Link href="/clinic/products/alerts" className="font-medium text-accent hover:underline">{t("openList")}</Link></Alert></div>}
      <SaveLine dirty={dirty} save={async () => { const r = await saveAlertRulesAction({ thresholds: values, rules: state }); if (r.ok) setTotal(r.data.total); return r; }} onSaved={() => setDirty(false)} />
    </>
  );
}
