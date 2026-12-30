"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { listBranches } from "@/lib/dal/clinic/catalogue";
import { saveBranchAction } from "../../actions";
import type { Failure } from "../../result";
import { ArchiveButton } from "../../../_ui/ArchiveButton";
import { Icon } from "../../../_ui/icons";
import { Records } from "../../../_ui/lists";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { iconButton, plain, primary } from "../../../_ui/styles";

type Row = Awaited<ReturnType<typeof listBranches>>[number];
type Draft = { id: string | null; name: string; address: string; phone: string; sortOrder: number };

/** The addresses the clinic works from. With one or none, nothing about places shows anywhere else. */
export function Branches({ rows }: { rows: Row[] }) {
  const t = useTranslations();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const close = () => { setDraft(null); setFailure(null); };
  const text = (key: "name" | "address" | "phone", max: number, required = false) => draft && (
    <Field label={t(`clinic.branch.${key}`)} required={required}><input value={draft[key]} maxLength={max} type={key === "phone" ? "tel" : "text"} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} className={inputClass} /></Field>
  );
  return (
    <>
      <Panel title={t("clinic.branch.many")} actions={<button type="button" className={plain} onClick={() => setDraft({ id: null, name: "", address: "", phone: "", sortOrder: rows.length })}><Icon name="plus" size={18} /> {t("clinic.branch.new")}</button>}>
        <p className="px-5 pb-2 text-sm">{t("clinic.branch.hint")}</p>
        <Records
          columns={[{ label: t("clinic.branch.name") }, { label: t("clinic.branch.address") }, { label: t("clinic.branch.phone") }, { label: t("clinic.branch.usedBy") }, { label: "", end: true }]}
          rows={rows.map((b) => ({
            key: b.id, faint: b.archived,
            cells: [
              b.name, b.address ?? "", b.phone ?? "", t("clinic.branch.uses", { people: b.people, rooms: b.rooms }),
              <span key="x" className="inline-flex justify-end">
                {!b.archived && <button type="button" className={iconButton} aria-label={t("clinic.settings.editNamed", { name: b.name })} onClick={() => setDraft({ id: b.id, name: b.name, address: b.address ?? "", phone: b.phone ?? "", sortOrder: b.sortOrder })}><Icon name="edit" size={18} /></button>}
                <ArchiveButton kind="branch" id={b.id} archived={b.archived} />
              </span>,
            ],
          }))}
          empty={t("clinic.branch.none")}
        />
      </Panel>
      {draft && (
        <Dialog
          title={t(draft.id ? "clinic.branch.edit" : "clinic.branch.new")} onClose={close}
          footer={<button type="button" className={primary} disabled={busy || !draft.name.trim()} onClick={() => start(async () => { const r = await saveBranchAction(draft); if (r.ok) close(); else setFailure(r); })}>{t("common.save")}</button>}
        >
          <div className="flex flex-col gap-4">
            {text("name", 80, true)}{text("address", 300)}{text("phone", 40)}
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
