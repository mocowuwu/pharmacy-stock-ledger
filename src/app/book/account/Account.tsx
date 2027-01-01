"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { Failure } from "@/app/(clinic)/clinic/result";
import { Check } from "@/app/(clinic)/_ui/fields";
import { Refusal } from "@/app/(clinic)/_ui/parts";
import { outline, primary, plain } from "../_ui/look";
import { accountLinkAction, clientSignInAction, clientSignOutAction, joinAction, saveMyDetailsAction } from "../actions";

export function SignIn({ mail, phone, clinic }: {
  mail: boolean; phone: string | null;
  /** The clinic the address names, whose clients alone sign in here. */
  clinic: string | null;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [who, setWho] = useState("");
  const [password, setPassword] = useState("");
  const [asking, setAsking] = useState(false);
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  if (asking) {
    return (
      <form className="m-auto flex w-full max-w-sm flex-col gap-3 pb-24" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await accountLinkAction(who, clinic); if (r.ok) setSent(true); else setFailure(r); }); }}>
        <h1 className="text-2xl font-semibold">{t("clinic.account.getLink")}</h1>
        {sent ? <p role="status" className="rounded-lg bg-accent-soft p-4 text-sm">{t("clinic.account.linkSent")}</p> : (
          <>
            <p className="text-muted">{t("clinic.account.getLinkHint")}</p>
            <Field label={t("clinic.client.email")}><input type="email" required value={who} maxLength={200} autoComplete="email" onChange={(e) => setWho(e.target.value)} className={inputClass} /></Field>
            <Refusal failure={failure} />
            <button className={primary} disabled={busy}>{t("clinic.account.sendLink")}</button>
          </>
        )}
        <button type="button" className={plain} onClick={() => { setAsking(false); setSent(false); setFailure(null); }}>{t("common.back")}</button>
      </form>
    );
  }
  return (
    <form className="m-auto flex w-full max-w-sm flex-col gap-3 pb-24" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await clientSignInAction({ clinic, who, password }); if (r.ok) { setFailure(null); router.refresh(); } else setFailure(r); }); }}>
      <h1 className="text-2xl font-semibold">{t("clinic.account.signIn")}</h1>
      <Field label={t("clinic.account.who")}><input value={who} required maxLength={200} autoComplete="username" autoCapitalize="none" onChange={(e) => setWho(e.target.value)} className={inputClass} /></Field>
      <Field label={t("clinic.account.password")}><input type="password" required value={password} maxLength={200} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} className={inputClass} /></Field>
      <Refusal failure={failure} />
      <button className={primary} disabled={busy}>{t("clinic.account.signIn")}</button>
      {mail ? <button type="button" className={plain} onClick={() => { setAsking(true); setFailure(null); }}>{t("clinic.account.firstTime")}</button> : phone && <p className="text-center text-sm text-muted">{t("clinic.account.askClinic", { phone })}</p>}
    </form>
  );
}

export function SignOut() {
  const t = useTranslations();
  const router = useRouter();
  const [busy, start] = useTransition();
  return <button type="button" className={plain} disabled={busy} onClick={() => start(async () => { await clientSignOutAction(); router.refresh(); })}>{t("clinic.account.signOut")}</button>;
}

export function Join({ token, name, contact }: { token: string; name: string; contact: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <form className="m-auto flex w-full max-w-sm flex-col gap-3 pb-24" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await joinAction(token, password); if (r.ok) router.replace("/book/account"); else setFailure(r); }); }}>
      <h1 className="text-2xl font-semibold text-balance">{t("clinic.account.welcome", { name })}</h1>
      <p className="text-muted">{t("clinic.account.choosePassword", { contact })}</p>
      {/* So a password manager stores it under the name they will sign in with. */}
      <input type="text" name="username" autoComplete="username" value={contact} readOnly hidden />
      <Field label={t("clinic.account.newPassword")} hint={t("clinic.account.passwordHint")}><input type="password" required value={password} maxLength={200} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} className={inputClass} /></Field>
      <Refusal failure={failure} />
      <button className={primary} disabled={busy}>{t("clinic.account.save")}</button>
    </form>
  );
}

type Me = { phone: string | null; email: string | null; address: string | null; birthday: string | null; remindBy: "whatsapp" | "email" | "none"; promoOptIn: boolean };
export function MyDetails({ me }: { me: Me }) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState({ ...me, phone: me.phone ?? "", email: me.email ?? "", address: me.address ?? "", birthday: me.birthday ?? "" });
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (change: Partial<typeof form>) => { setForm({ ...form, ...change }); setSaved(false); };
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold">{t("clinic.account.details")}</h2>
      <form className="flex flex-col gap-4 rounded-xl border border-rule bg-surface p-4" onSubmit={(e) => { e.preventDefault(); start(async () => { const { phone, email, address, birthday, remindBy, promoOptIn } = form; const r = await saveMyDetailsAction({ phone, email: email || null, address: address || null, birthday: birthday || null, remindBy, promoOptIn }); setFailure(r.ok ? null : r); setSaved(r.ok); if (r.ok) router.refresh(); }); }}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("clinic.client.phone")} required><input type="tel" required value={form.phone} maxLength={40} autoComplete="tel" onChange={(e) => set({ phone: e.target.value })} className={inputClass} /></Field>
          <Field label={t("clinic.client.email")}><input type="email" value={form.email} maxLength={200} autoComplete="email" onChange={(e) => set({ email: e.target.value })} className={inputClass} /></Field>
          <Field label={t("clinic.info.birthday")}><input type="date" value={form.birthday} onChange={(e) => set({ birthday: e.target.value })} className={inputClass} /></Field>
          <Field label={t("clinic.info.reminders")}><select value={form.remindBy} onChange={(e) => set({ remindBy: e.target.value as Me["remindBy"] })} className={inputClass}>{(["whatsapp", "email", "none"] as const).map((o) => <option key={o} value={o}>{t(`clinic.info.by.${o}`)}</option>)}</select></Field>
          <div className="sm:col-span-2"><Field label={t("clinic.info.address")}><textarea rows={2} value={form.address} maxLength={500} autoComplete="street-address" onChange={(e) => set({ address: e.target.value })} className={inputClass} /></Field></div>
        </div>
        <Check checked={form.promoOptIn} onChange={(promoOptIn) => set({ promoOptIn })}>{t("clinic.account.promotions")}</Check>
        <Refusal failure={failure} />
        <div className="flex items-center justify-end gap-3"><span role="status" className="text-sm text-muted">{saved && t("clinic.saved")}</span><button className={outline} disabled={busy}>{t("common.save")}</button></div>
      </form>
    </section>
  );
}
