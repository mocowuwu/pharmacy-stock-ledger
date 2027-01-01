"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { startTransactionAction } from "../actions";
import type { Failure } from "../result";
import { ClientPicker, type PickedClient } from "../../_ui/ClientPicker";
import { Ask } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Dialog, Refusal } from "../../_ui/parts";
import { create, outline, primary } from "../../_ui/styles";

/** A bill with no appointment behind it: a walk-in, or somebody buying a voucher. */
export function NewTransaction({ canAdd, asked = false }: { canAdd: boolean; asked?: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const [open, setOpen] = useState(asked);
  const [client, setClient] = useState<PickedClient | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const begin = () =>
    start(async () => {
      const result = await startTransactionAction(client?.id ?? null);
      if (result.ok) router.push(`/clinic/checkout/${result.data}`);
      else setFailure(result);
    });
  return (
    <>
      <button type="button" className={create} onClick={() => setOpen(true)}><Icon name="plus" size={18} /> {t("clinic.checkout.new")}</button>
      {open && (
        <Dialog
          title={t("clinic.checkout.new")} onClose={() => setOpen(false)}
          footer={<button type="button" className={client ? primary : outline} disabled={busy} onClick={begin}>{t(client ? "clinic.checkout.start" : "clinic.checkout.startWalkIn")}</button>}
        >
          <ClientPicker label={<Ask icon="clients">{t("clinic.book.who")}</Ask>} value={client} onChange={setClient} canAdd={canAdd} />
          <div className="mt-3"><Refusal failure={failure} /></div>
        </Dialog>
      )}
    </>
  );
}
