"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "../../../_ui/icons";
import { iconButton } from "../../../_ui/styles";

/** The head of a checkout: the way back, who it is for, and which of the two steps this is. */
export function CheckoutBar({ title, over, step, back }: { title: ReactNode; over: string; step: 1 | 2; back: string | (() => void) }) {
  const t = useTranslations();
  return (
    <div className="relative z-10 flex flex-wrap items-center gap-x-2 border-b border-rule bg-surface px-2 py-1 shadow-[0_1px_3px_rgba(0,0,0,0.14)] sm:px-4">
      {typeof back === "string"
        ? <Link href={back} className={iconButton} aria-label={t("common.back")}><Icon name="left" /></Link>
        : <button type="button" onClick={back} className={iconButton} aria-label={t("common.back")}><Icon name="left" /></button>}
      <div className="min-w-0 flex-1 py-1 sm:pl-3">
        <p className="text-xs leading-tight">{over}</p>
        <h1 className="truncate text-lg leading-tight">{title}</h1>
      </div>
      <ol className="flex items-center gap-2 text-xs leading-tight uppercase max-sm:w-full max-sm:justify-center max-sm:pb-1">
        {([1, 2] as const).map((n) => (
          <li key={n} aria-current={step === n ? "step" : undefined} className={`flex items-center gap-2 ${step === n ? "font-medium text-accent" : step > n ? "text-accent" : "text-muted"}`}>
            {n === 2 && <Icon name="right" size={15} className="text-muted" />}
            <span>{t("clinic.checkout.step", { n })}<br />{t(`clinic.checkout.step${n}`)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The work at the left, and the order summary down the right side. */
export function CheckoutBody({ children, side }: { children: ReactNode; side: ReactNode }) {
  const t = useTranslations();
  return (
    <div className="flex flex-1 flex-col lg:flex-row">
      <div className="min-w-0 flex-1 p-3 sm:p-6"><div className="mx-auto flex w-full max-w-[56rem] flex-col gap-3">{children}</div></div>
      <aside aria-label={t("clinic.checkout.summary")} className="shrink-0 border-line bg-surface p-5 max-lg:border-t lg:min-h-[calc(100dvh-7.25rem)] lg:w-[18.5rem] lg:border-l">
        <div className="flex flex-col gap-4 lg:sticky lg:top-20">
          <h2 className="text-lg">{t("clinic.checkout.summary")}</h2>
          {side}
        </div>
      </aside>
    </div>
  );
}

/** A form that opens inside the card of items, to sell something that is not searched for. */
export function InlineForm({ title, children, actions }: { title: string; children: ReactNode; actions: ReactNode }) {
  return (
    <section aria-label={title} className="mt-2 border-t border-rule pt-3">
      <h3 className="mb-2 text-[0.9375rem]">{title}</h3>
      <div className="flex flex-col gap-3">{children}</div>
      <div className="mt-3 flex flex-wrap justify-end gap-2">{actions}</div>
    </section>
  );
}
