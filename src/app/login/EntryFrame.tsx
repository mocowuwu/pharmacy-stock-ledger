import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { clinicFont } from "@/app/fonts/clinic";
import { MAKER } from "@/lib/brand";
import { clinicLook } from "@/lib/dal/clinic/site";
import { isDemo } from "@/lib/demo";

/**
 * The page around signing in and choosing a new password: the business's own
 * logo and name over one white card, in the look of everything behind it.
 */
export async function EntryFrame({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  const [t, look] = await Promise.all([getTranslations(), clinicLook()]);
  return (
    <div className={`clinic flex min-h-dvh flex-1 flex-col ${clinicFont.variable}`}>
      <main className="flex flex-1 flex-col items-center justify-center bg-surface-2 px-4 py-10">
        <div className="flex w-full max-w-sm flex-col items-center text-center">
          {look.logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- the business's own upload, served by this app
            <img src={look.logo} alt="" className="mb-3 h-16 max-w-52 object-contain" />
          ) : (
            <span aria-hidden="true" className="mb-3 flex h-14 w-14 items-center justify-center rounded-lg bg-accent text-2xl font-bold text-accent-contrast">{look.brand.trim().charAt(0).toUpperCase()}</span>
          )}
          <p className="text-xl font-medium [overflow-wrap:anywhere]">{look.brand}</p>
          {isDemo() && (
            <p className="mt-2 text-xs text-muted">
              <span className="mr-2 rounded-sm bg-warning-soft px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide text-warning-ink uppercase">{t("app.demoBadge")}</span>
              {t("app.demoHint")}
            </p>
          )}
        </div>
        <section className="mt-6 w-full max-w-sm rounded border border-line bg-surface px-6 py-6">
          <h1 className="text-lg leading-tight">{title}</h1>
          {hint && <div className="mt-1 text-sm text-muted">{hint}</div>}
          <div className="mt-5">{children}</div>
        </section>
        {/* The maker's mark, quiet and last, so the name above stays what this page is about. */}
        <p className="mt-8 text-xs tracking-[0.2em] text-faint select-none">{MAKER}</p>
      </main>
    </div>
  );
}
