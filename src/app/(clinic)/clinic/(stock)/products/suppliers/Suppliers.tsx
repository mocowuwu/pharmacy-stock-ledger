"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../result";
import { saveSupplierAction } from "../../../stock-actions";
import { Field, filled, inputClass } from "../../../../_ui/form";
import { Head } from "../../../../_ui/Head";
import { Icon } from "../../../../_ui/icons";
import { Records } from "../../../../_ui/lists";
import { Dialog, Refusal, Tag } from "../../../../_ui/parts";
import { create, neutral, primary } from "../../../../_ui/styles";

type Supplier = { id: string; isSystem: boolean; name: string; contactPerson: string; phone: string; email: string; address: string; notes: string };
const NEW: Supplier = { id: "", isSystem: false, name: "", contactPerson: "", phone: "", email: "", address: "", notes: "" };

/** Who the stock comes from: orders are emailed to them, and every batch says whose it was. */
export function Suppliers({ rows, edit }: { rows: Supplier[]; edit: boolean }) {
  const t = useTranslations();
  const [open, setOpen] = useState<Supplier | null>(null);
  const [text, setText] = useState("");
  const seen = rows.filter((s) => `${s.name} ${s.contactPerson} ${s.phone} ${s.email}`.toLowerCase().includes(text.trim().toLowerCase()));
  return (
    <>
      <Head title={t("clinic.stock.item.suppliers")} hint={t("suppliers.subtitle")}>
        {edit && <button type="button" className={create} onClick={() => setOpen(NEW)}><Icon name="plus" size={18} /> {t("suppliers.new")}</button>}
        <input value={text} onChange={(e) => setText(e.target.value)} inputMode="search" placeholder={t("common.search")} aria-label={t("common.search")} className={`${filled} w-full sm:w-64`} />
      </Head>
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("common.name") }, { label: t("suppliers.contactPerson") }, { label: t("suppliers.phone") }, { label: t("suppliers.email") }, { label: t("suppliers.address") }]}
          rows={seen.map((s) => ({
            key: s.id, onOpen: edit && !s.isSystem ? () => setOpen(s) : undefined,
            cells: [<span key="n">{s.name} {s.isSystem && <Tag>{t("suppliers.system")}</Tag>}</span>, s.isSystem ? <span key="h" className="text-muted">{t("suppliers.systemHint")}</span> : s.contactPerson, s.phone, s.email, s.address],
          }))}
          empty={t(text.trim() ? "clinic.checkout.noMatch" : "suppliers.emptyBody")}
        />
      </div>
      {open && <Edit key={open.id} supplier={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Edit({ supplier, onClose }: { supplier: Supplier; onClose: () => void }) {
  const t = useTranslations();
  const [form, setForm] = useState(supplier);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const text = (key: "name" | "contactPerson" | "phone" | "email" | "address" | "notes", max = 200, type = "text") => (
    <Field label={t(`suppliers.${key}`)} required={key === "name"} error={failure?.fields?.[key] ? t(`errors.${failure.fields[key]}`) : undefined}>
      <input type={type} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} maxLength={max} className={inputClass} />
    </Field>
  );
  const save = () => start(async () => {
    const { name, contactPerson, phone, email, address, notes } = form;
    const r = await saveSupplierAction(supplier.id || null, { name, contactPerson, phone, email, address, notes });
    if (r.ok) onClose(); else setFailure(r);
  });
  return (
    <Dialog
      title={supplier.name || t("suppliers.new")} onClose={onClose}
      footer={<><button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button><button type="button" className={primary} disabled={busy || !form.name.trim()} onClick={save}>{t("common.save")}</button></>}
    >
      <div className="flex flex-col gap-4">
        {text("name")}{text("contactPerson")}
        <div className="grid gap-4 sm:grid-cols-2">{text("phone", 200, "tel")}{text("email", 200, "email")}</div>
        {text("address", 500)}{text("notes", 2000)}
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
