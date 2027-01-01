"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { BranchRow, branchPeople } from "@/lib/dal/clinic/catalogue";
import { saveBranchAction } from "../../actions";
import type { Failure } from "../../result";
import { ArchiveButton } from "../../../_ui/ArchiveButton";
import { Check } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Records } from "../../../_ui/lists";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { TickList } from "../../../_ui/pickers";
import { iconButton, plain, primary } from "../../../_ui/styles";

type People = Awaited<ReturnType<typeof branchPeople>>;

/** The clinics of the business. Each has a book, a shelf, a drawer and figures of its own. */
export function Branches({ rows, people, separate }: { rows: BranchRow[]; people: People | null; separate: boolean }) {
  const t = useTranslations();
  const [open, setOpen] = useState<BranchRow | "new" | null>(null);
  const used = rows.filter((b) => !b.archived);
  const nameOf = (id: string) => rows.find((b) => b.id === id)?.shownAs ?? "";
  return (
    <>
      <Panel title={t("clinic.branch.many")} actions={<button type="button" className={plain} onClick={() => setOpen("new")}><Icon name="plus" size={18} /> {t("clinic.branch.new")}</button>}>
        <p className="px-5 pb-2 text-sm">{t(separate ? "clinic.branch.hintSeparate" : "clinic.branch.hint")}</p>
        {used.length > 1 && <p className="px-5 pb-2 text-sm">{t("clinic.branch.switchHint")}</p>}
        <Records
          columns={[{ label: t("clinic.branch.name") }, { label: t("clinic.branch.address") }, { label: t("clinic.branch.stock") }, { label: t("clinic.branch.usedBy") }, { label: "", end: true }]}
          rows={rows.map((b) => ({
            key: b.id, faint: b.archived,
            cells: [
              b.shownAs, [b.address, b.phone].filter(Boolean).join(" · "), b.stockBranchId ? t("clinic.branch.sharedWith", { name: nameOf(b.stockBranchId) }) : t("clinic.branch.products", { count: b.products }),
              t("clinic.branch.uses", { people: b.people, rooms: b.rooms }),
              <span key="x" className="inline-flex justify-end">
                {!b.archived && b.yours && <button type="button" className={iconButton} aria-label={t("clinic.settings.editNamed", { name: b.shownAs })} onClick={() => setOpen(b)}><Icon name="edit" size={18} /></button>}
                {!b.main && <ArchiveButton kind="branch" id={b.id} archived={b.archived} />}
              </span>,
            ],
          }))}
          empty={t("clinic.branch.none")}
        />
      </Panel>
      {open && <Editor key={open === "new" ? "new" : open.id} branch={open === "new" ? null : open} others={used.filter((b) => open === "new" || b.id !== open.id)} people={people} separate={separate} onClose={() => setOpen(null)} />}
    </>
  );
}

function Editor({ branch, others, people, separate, onClose }: { branch: BranchRow | null; others: BranchRow[]; people: People | null; separate: boolean; onClose: () => void }) {
  const t = useTranslations();
  const staff = people?.filter((p) => !p.isOwner) ?? [];
  const had = staff.filter((p) => branch && p.branches?.includes(branch.id)).map((p) => p.id);
  const [draft, setDraft] = useState({
    name: branch?.name ?? "", address: branch?.address ?? "", phone: branch?.phone ?? "", licenceNumber: branch?.licenceNumber ?? "",
    online: branch?.online ?? false, stockBranchId: branch?.stockBranchId ?? "",
  });
  const [users, setUsers] = useState(had);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const text = (key: "name" | "address" | "phone" | "licenceNumber", max: number, more: { required?: boolean; hint?: string; placeholder?: string } = {}) => (
    <Field label={t(`clinic.branch.${key}`)} required={more.required} hint={more.hint}><input value={draft[key]} maxLength={max} placeholder={more.placeholder} type={key === "phone" ? "tel" : "text"} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} className={inputClass} /></Field>
  );
  const changed = users.length !== had.length || users.some((id) => !had.includes(id));
  const save = () => start(async () => {
    const r = await saveBranchAction({ id: branch?.id ?? null, ...draft, stockBranchId: draft.stockBranchId || null, ...(branch ? {} : { sortOrder: others.length }), ...(changed && { userIds: users }) });
    if (r.ok) onClose(); else setFailure(r);
  });
  // A shelf that is itself borrowed cannot be lent on.
  const lenders = others.filter((b) => !b.stockBranchId);
  return (
    <Dialog
      title={t(branch ? "clinic.branch.edit" : "clinic.branch.new")} onClose={onClose}
      footer={<button type="button" className={primary} disabled={busy || (!branch?.main && !draft.name.trim())} onClick={save}>{t("common.save")}</button>}
    >
      <div className="flex flex-col gap-4">
        {branch?.main ? text("name", 80, { hint: t("clinic.branch.mainName"), placeholder: branch.shownAs }) : text("name", 80, { required: true })}
        {text("address", 300)}{text("phone", 40)}{text("licenceNumber", 80)}
        {!branch?.main && !separate && (
          <Field label={t("clinic.branch.stock")} hint={t(draft.stockBranchId ? "clinic.branch.sharedHint" : "clinic.branch.ownHint")}>
            <select value={draft.stockBranchId} onChange={(e) => setDraft({ ...draft, stockBranchId: e.target.value })} className={inputClass}>
              <option value="">{t("clinic.branch.ownShelf")}</option>
              {lenders.map((b) => <option key={b.id} value={b.id}>{t("clinic.branch.sharedWith", { name: b.shownAs })}</option>)}
            </select>
          </Field>
        )}
        <Check checked={draft.online} onChange={(online) => setDraft({ ...draft, online })}>{t("clinic.branch.online")}</Check>
        {people && (
          <div>
            <p className="text-sm font-medium">{t("clinic.branch.people")}</p>
            <p className="mb-1.5 text-sm text-muted">{t("clinic.branch.peopleHint")}</p>
            <TickList label={t("clinic.branch.people")} options={staff} value={users} onChange={setUsers} />
          </div>
        )}
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
