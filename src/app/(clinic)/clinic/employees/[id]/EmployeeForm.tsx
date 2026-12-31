"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { EmployeeInput } from "@/lib/clinic/catalogue";
import { employeeFutureAction, saveEmployeeAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, ColorField, CountInput, Radios } from "../../../_ui/fields";
import { Dialog, Panel, Refusal, SaveBar } from "../../../_ui/parts";
import { outline, primary, plain } from "../../../_ui/styles";
import { TickList, type Named } from "../../../_ui/pickers";
import { PictureField, type Picture } from "../../../_ui/PictureField";

type Form = Omit<EmployeeInput, "week" | "details"> & { details: NonNullable<EmployeeInput["details"]> };

/** What each tab of a person holds. They are one record, so each saves the whole of it. */
export function EmployeeForm({ part, initial, username, isNew, services, branches, maySuspend, photo = null }: {
  part: "personal" | "setup" | "portfolio"; initial: Form; username: string; isNew: boolean; services: Named[]; branches: Named[]; maySuspend: boolean; photo?: Picture | null;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [leaving, setLeaving] = useState<{ alone: number; shared: number } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [state, setState] = useState<"clean" | "dirty" | "saved">("clean");
  const [busy, start] = useTransition();
  const top = useRef<HTMLDivElement>(null);
  const d = form.details;
  const set = (change: Partial<Form>) => { setState("dirty"); setForm({ ...form, ...change }); };
  const detail = (change: Partial<Form["details"]>) => set({ details: { ...d, ...change } });
  const text = (key: "email" | "phone" | "address" | "birthday" | "hiredOn" | "leftOn", type = "text") => (
    <Field label={t(`clinic.employee.${key}`)}>
      <input type={type} value={d[key] ?? ""} maxLength={300} onChange={(e) => detail({ [key]: e.target.value || null })} className={inputClass} />
    </Field>
  );
  const write = (extra: { cancelFuture?: boolean; suspend?: boolean } = {}) =>
    start(async () => {
      const r = await saveEmployeeAction({ ...form, ...extra });
      setLeaving(null);
      if (!r.ok) { setFailure(r); top.current?.scrollIntoView({ block: "center" }); return; }
      setFailure(null); setState("saved");
      if (isNew) router.push(`/clinic/employees/${form.userId}/setup`);
    });
  const save = () => {
    // Somebody leaving: ask what becomes of the visits they were going to do.
    if (!initial.active || form.active || isNew) return write();
    start(async () => {
      const r = await employeeFutureAction(form.userId);
      if (r.ok) setLeaving(r.data);
      else setFailure(r);
    });
  };
  return (
    <>
      {failure && <div ref={top}><Refusal failure={failure} /></div>}
      {part === "personal" && (
        <>
          <Panel title={t("clinic.employee.basic")}>
            <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-2 lg:grid-cols-3">
              <Field label={t("common.name")} required><input value={form.displayName} maxLength={120} onChange={(e) => set({ displayName: e.target.value })} className={inputClass} /></Field>
              <Field label={t("clinic.employee.title")}><input value={form.title ?? ""} maxLength={120} placeholder={t("clinic.employee.titleHint")} onChange={(e) => set({ title: e.target.value })} className={inputClass} /></Field>
              {text("birthday", "date")}
              {text("email", "email")}
              {text("phone", "tel")}
            </div>
          </Panel>
          <Panel title={t("clinic.employee.address")}><div className="px-5 pt-1 pb-5">{text("address")}</div></Panel>
        </>
      )}
      {part === "setup" && (
        <>
          <Panel title={t("clinic.employee.accountInfo")}>
            <p className="px-5 pb-5 text-sm">{t("clinic.employee.login", { username })}{maySuspend && <Link href={`/clinic/employees/${form.userId}/account`} className={`ml-1 ${plain}`}>{t("clinic.level.account")}</Link>}</p>
          </Panel>
          <Panel title={t("clinic.employee.notifications")}>
            <div className="px-5 pb-3">
              <p className="text-sm">{t("clinic.employee.notify")}</p>
              <Check checked={d.notifyEmail} disabled={!d.email} onChange={(notifyEmail) => detail({ notifyEmail })}>{t("clinic.employee.email")}{!d.email && <span className="text-muted"> · {t("clinic.employee.noEmail")}</span>}</Check>
            </div>
          </Panel>
          <Panel title={t("clinic.employee.contractorTitle")}>
            <div className="px-5 pb-3"><YesOrNo label={t("clinic.employee.contractorTitle")} on={d.contractor} onChange={(contractor) => detail({ contractor })} /><p className="text-sm text-muted">{t("clinic.employee.contractor")}</p></div>
          </Panel>
          <Panel title={t("clinic.employee.statusTitle")}>
            <div className="px-5 pb-5">
              <Check checked={form.active} onChange={(active) => set({ active, details: { ...d, leftOn: active ? null : d.leftOn } })}>{t("clinic.employee.employed")}</Check>
              <Check checked={d.onBook} disabled={!form.active} onChange={(onBook) => detail({ onBook })}>{t("clinic.employee.active")}</Check>
              <Check checked={form.onlineBookable} disabled={!form.active || !d.onBook} onChange={(onlineBookable) => set({ onlineBookable })}>{t("clinic.employee.online")}</Check>
              <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
                {text("hiredOn", "date")}
                {text("leftOn", "date")}
                {branches.length > 0 && (
                  <Field label={t("clinic.branch.one")}>
                    <select value={d.branchId ?? ""} onChange={(e) => detail({ branchId: e.target.value || null })} className={inputClass}>
                      <option value="">{t("clinic.branch.any")}</option>
                      {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </Field>
                )}
                <Field label={t("clinic.employee.order")} hint={t("clinic.employee.orderHint")}><CountInput value={d.sortOrder} max={9999} label={t("clinic.employee.order")} onChange={(sortOrder) => detail({ sortOrder })} /></Field>
                <ColorField label={t("clinic.employee.color")} value={d.color} onChange={(color) => detail({ color })} />
              </div>
            </div>
          </Panel>
          <Panel title={t("clinic.employee.limits")}>
            <div className="flex flex-col gap-2 px-5 pb-4">
              <YesOrNo label={t("clinic.employee.limits")} on={d.services != null} onChange={(on) => detail({ services: on ? services.map((s) => s.id) : null })} />
              {d.services && <><p className="text-sm">{t("clinic.employee.limited")}</p><TickList label={t("clinic.employee.limits")} options={services} value={d.services} onChange={(ids) => detail({ services: ids })} /></>}
            </div>
          </Panel>
        </>
      )}
      {part === "portfolio" && (
        <Panel title={t("clinic.employee.tab.portfolio")}>
          <div className="flex flex-col gap-3.5 px-5 pt-1 pb-5">
            <PictureField kind="employee" ownerId={form.userId} pictures={photo ? [photo] : []} label={t("clinic.employee.photo")} hint={t("clinic.employee.photoHint")} />
            <Field label={t("clinic.employee.bio")}><textarea rows={4} value={form.bio ?? ""} maxLength={1000} onChange={(e) => set({ bio: e.target.value })} className={inputClass} /></Field>
            <Check checked={d.onSite} disabled={!form.active} onChange={(onSite) => detail({ onSite })}>{t("clinic.employee.onSite")}</Check>
          </div>
        </Panel>
      )}
      <SaveBar>
        <span role="status" className="text-sm text-muted">{state === "saved" ? t("clinic.saved") : ""}</span>
        <button type="button" className={primary} disabled={busy || !form.displayName.trim() || (!isNew && state !== "dirty")} onClick={save}>{t(isNew ? "clinic.next" : "common.save")}</button>
      </SaveBar>
      {leaving && <Leaving visits={leaving} busy={busy} maySuspend={maySuspend} onClose={() => setLeaving(null)} onSave={write} />}
    </>
  );
}

function YesOrNo({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  const t = useTranslations();
  return <Radios inline label={label} value={on ? "yes" : "no"} options={[{ value: "no", label: t("common.no") }, { value: "yes", label: t("common.yes") }]} onChange={(v) => onChange(v === "yes")} />;
}

function Leaving({ visits, busy, maySuspend, onClose, onSave }: {
  visits: { alone: number; shared: number }; busy: boolean; maySuspend: boolean; onClose: () => void; onSave: (extra: { cancelFuture: boolean; suspend: boolean }) => void;
}) {
  const t = useTranslations();
  const [suspend, setSuspend] = useState(false);
  return (
    <Dialog
      title={t("clinic.employee.leavingTitle")} onClose={onClose}
      footer={
        visits.alone > 0
          ? <><button type="button" className={outline} disabled={busy} onClick={() => onSave({ cancelFuture: false, suspend })}>{t("clinic.employee.keepVisits")}</button><button type="button" className={primary} disabled={busy} onClick={() => onSave({ cancelFuture: true, suspend })}>{t("clinic.employee.cancelVisits", { count: visits.alone })}</button></>
          : <button type="button" className={primary} disabled={busy} onClick={() => onSave({ cancelFuture: false, suspend })}>{t("common.save")}</button>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <p>{visits.alone > 0 ? t("clinic.employee.leavingVisits", { count: visits.alone }) : t("clinic.employee.leavingNone")}</p>
        {visits.shared > 0 && <p className="text-muted">{t("clinic.employee.leavingShared", { count: visits.shared })}</p>}
        {maySuspend && <Check checked={suspend} onChange={setSuspend}>{t("clinic.employee.suspend")}</Check>}
      </div>
    </Dialog>
  );
}
