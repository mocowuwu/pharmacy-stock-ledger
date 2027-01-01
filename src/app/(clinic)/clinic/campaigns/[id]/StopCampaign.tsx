"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { stopCampaignAction } from "../../actions";
import type { Failure } from "../../result";
import { Dialog, Refusal } from "../../../_ui/parts";
import { danger, neutral } from "../../../_ui/styles";

export function StopCampaign({ id }: { id: string }) {
  const t = useTranslations();
  const [asking, setAsking] = useState<{ x: number; y: number } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <>
      <button type="button" className={danger} onClick={(e) => { setFailure(null); setAsking({ x: e.clientX, y: e.clientY }); }}>{t("clinic.campaign.stop")}</button>
      {asking && (
        <Dialog
          title={t("clinic.campaign.stop")} at={asking} onClose={() => setAsking(null)}
          footer={
            <>
              <button type="button" className={neutral} onClick={() => setAsking(null)}>{t("common.back")}</button>
              <button type="button" className={danger} disabled={busy} onClick={() => start(async () => { const r = await stopCampaignAction(id); if (r.ok) setAsking(null); else setFailure(r); })}>{t("clinic.campaign.stop")}</button>
            </>
          }
        >
          <p className="text-sm">{t("clinic.campaign.stopSure")}</p>
          <Refusal failure={failure} />
        </Dialog>
      )}
    </>
  );
}
