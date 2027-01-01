"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { separateClinicsAction } from "../../actions";
import type { Failure } from "../../result";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { plain, primary } from "../../../_ui/styles";

/** Whether the locations share their lists or each keep their own. Says what will happen before it does. */
export function Separate({ on, mayChange }: { on: boolean; mayChange: boolean }) {
  const t = useTranslations();
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const turn = () => start(async () => {
    const r = await separateClinicsAction(!on);
    if (!r.ok) return setFailure(r);
    setSaid(on ? t("clinic.branch.sharedDone") : t("clinic.branch.separatedDone", { count: r.data.both }));
    setAsking(false);
  });
  const open = () => { setFailure(null); setSaid(null); setAsking(true); };
  return (
    <Panel title={t("clinic.branch.separate")} actions={mayChange && <button type="button" className={plain} onClick={open}>{t(on ? "clinic.branch.separateUndo" : "clinic.branch.separateDo")}</button>}>
      <div className="flex flex-col gap-2 px-5 pb-5 text-sm">
        <p>{t(on ? "clinic.branch.separateOn" : "clinic.branch.separateOff")}</p>
        {!mayChange && <p className="text-muted">{t("clinic.branch.separateOwner")}</p>}
        <p role="status" className={said ? "font-medium" : "sr-only"}>{said}</p>
      </div>
      {asking && (
        <Dialog
          title={t(on ? "clinic.branch.separateUndoAsk" : "clinic.branch.separateAsk")} onClose={() => setAsking(false)}
          footer={<button type="button" className={primary} disabled={busy} onClick={turn}>{t(on ? "clinic.branch.separateUndo" : "clinic.branch.separateDo")}</button>}
        >
          <div className="flex flex-col gap-3 text-sm">
            {(on ? ["separateUndoWhat", "separateUndoPay"] as const : ["separateWhat", "separateNumbers", "separateBoth", "separateStock", "separateStays"] as const).map((key) => <p key={key}>{t(`clinic.branch.${key}`)}</p>)}
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </Panel>
  );
}
