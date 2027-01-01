"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { revokePhoneAction } from "../../setup-actions";
import type { Failure } from "../../result";
import { Dialog, Refusal } from "../../../_ui/parts";
import { danger, neutral, plain } from "../../../_ui/styles";

/** Cuts a phone off for good, which is why it asks first. */
export function RevokePhone({ id, name }: { id: string; name: string }) {
  const t = useTranslations();
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <>
      <button type="button" className={plain} onClick={() => setAsking(true)}>{t("devices.revoke")}</button>
      {asking && (
        <Dialog
          title={`${t("devices.revoke")}: ${name}`} onClose={() => setAsking(false)}
          footer={
            <>
              <button type="button" className={neutral} onClick={() => setAsking(false)}>{t("common.cancel")}</button>
              <button type="button" className={danger} disabled={busy} onClick={() => start(async () => { const r = await revokePhoneAction(id); if (r.ok) setAsking(false); else setFailure(r); })}>{t("devices.revoke")}</button>
            </>
          }
        >
          <p className="text-left text-sm">{t("devices.revokeHint")}</p>
          <Refusal failure={failure} />
        </Dialog>
      )}
    </>
  );
}
