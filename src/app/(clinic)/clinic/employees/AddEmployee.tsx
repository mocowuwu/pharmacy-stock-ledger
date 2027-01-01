"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import { addLoginAction } from "../actions";
import type { Failure } from "../result";
import { CopyLine } from "../../_ui/CopyLine";
import { Radios } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Dialog, Refusal } from "../../_ui/parts";
import { create, neutral, primary } from "../../_ui/styles";

/**
 * Everybody on the book signs in with an account of their own. So the first
 * question is which: one that is there already, or a new one made here, whose
 * password is shown this once. `levels` is null for whoever may not make accounts.
 */
export function AddEmployee({ candidates, levels }: { candidates: Array<{ id: string; name: string; username: string }>; levels: Array<{ id: string; name: string }> | null }) {
  const t = useTranslations();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [way, setWay] = useState<"new" | "known">(levels ? "new" : "known");
  const [known, setKnown] = useState(candidates[0]?.id ?? "");
  const [form, setForm] = useState({ fullName: "", username: "", access: "provider" });
  const [made, setMade] = useState<{ userId: string; username: string; temporaryPassword: string } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const go = (id: string) => router.push(`/clinic/employees/${id}`);
  const next = () => {
    if (way === "known") return go(known);
    start(async () => { const r = await addLoginAction(form); if (r.ok) { setMade(r.data); setFailure(null); } else setFailure(r); });
  };
  const ready = way === "known" ? known !== "" : form.fullName.trim() !== "" && form.username.trim() !== "";
  return (
    <>
      <button type="button" className={create} onClick={() => setOpen(true)}><Icon name="plus" size={18} /> {t("clinic.employee.addNew")}</button>
      {open && (made ? (
        <Dialog title={t("users.passwordTitle", { username: made.username })} onClose={() => go(made.userId)} footer={<button type="button" className={primary} onClick={() => go(made.userId)}>{t("users.passwordDone")}</button>}>
          <div className="flex flex-col gap-3 text-sm"><p>{t("users.passwordBody", { name: form.fullName })}</p><CopyLine label={t("users.passwordTitle", { username: made.username })} value={made.temporaryPassword} /></div>
        </Dialog>
      ) : (
        <Dialog
          title={t("clinic.employee.addNew")} onClose={() => setOpen(false)}
          footer={<><button type="button" className={neutral} onClick={() => setOpen(false)}>{t("common.cancel")}</button><button type="button" className={primary} disabled={busy || !ready} onClick={next}>{t("clinic.next")}</button></>}
        >
          <div className="flex flex-col gap-3">
            <Refusal failure={failure} />
            {levels && <Radios label={t("clinic.employee.account")} value={way} options={[{ value: "new", label: t("clinic.employee.accountNew") }, { value: "known", label: t("clinic.employee.accountKnown") }]} onChange={setWay} />}
            {way === "known" ? (
              candidates.length === 0 ? <Alert tone="notice">{t(levels ? "clinic.employee.allAdded" : "clinic.employee.askOwner")}</Alert> : (
                <Field label={t("clinic.employee.account")}>
                  <select value={known} onChange={(e) => setKnown(e.target.value)} className={inputClass}>{candidates.map((c) => <option key={c.id} value={c.id}>{c.name} (@{c.username})</option>)}</select>
                </Field>
              )
            ) : (
              <>
                <Field label={t("users.fullName")} required><input value={form.fullName} maxLength={120} autoComplete="off" onChange={(e) => setForm({ ...form, fullName: e.target.value })} className={inputClass} /></Field>
                <Field label={t("users.username")} hint={t("users.usernameHint")} required><input value={form.username} maxLength={40} autoCapitalize="none" autoComplete="off" onChange={(e) => setForm({ ...form, username: e.target.value })} className={inputClass} /></Field>
                <Field label={t("clinic.level.level")}><select value={form.access} onChange={(e) => setForm({ ...form, access: e.target.value })} className={inputClass}>{levels?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
              </>
            )}
          </div>
        </Dialog>
      ))}
    </>
  );
}
