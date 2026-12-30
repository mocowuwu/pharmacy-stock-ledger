import { clinicFont } from "@/app/fonts/clinic";
import type { CSSProperties, ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { inkOn, pale, readable } from "@/lib/clinic/color";

export const brandStyle = (color: string) => ({ "--brand": readable(color), "--brand-fill": color, "--brand-ink": inkOn(color), "--brand-pale": pale(color) }) as CSSProperties;

/** The page every client sees: the clinic's name, its colour, and nothing of the app around it. */
export function Frame({ brand, logo, color, children, action, named = true, flush = false }: {
  brand: string; logo: string | null; color: string; children: ReactNode; action?: ReactNode;
  /** Off where the page itself opens with the name. */
  named?: boolean;
  /** For what brings its own margins. */
  flush?: boolean;
}) {
  return (
    <main className={`${clinicFont.variable} clinic branded flex min-h-dvh flex-1 flex-col`} style={brandStyle(color)}>
      {(named || logo || action) && (
        <header className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 pt-4">
          <span className="flex min-w-0 items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
            {logo && <img src={logo} alt="" className="h-11 max-w-32 shrink-0 rounded-md object-contain" />}
            {named && <span className="truncate font-semibold">{brand}</span>}
          </span>
          {action}
        </header>
      )}
      {flush ? <div className="flex flex-1 flex-col pt-4">{children}</div> : <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pt-6">{children}</div>}
    </main>
  );
}

/** One short thing to say, in the middle of the page. */
export function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="m-auto max-w-md pb-24 text-center">
      <h1 className="text-2xl font-semibold text-balance">{title}</h1>
      {children && <div className="mt-2 text-muted">{children}</div>}
    </div>
  );
}

/** The same words for a link that ran out, was used, or never was. */
export async function DeadLink({ phone }: { phone: string | null }) {
  const t = await getTranslations();
  return (
    <Notice title={t("clinic.errors.link_dead")}>
      <p>{t("clinic.public.deadLink")}</p>
      {phone && <p className="tabular mt-1 font-medium">{phone}</p>}
    </Notice>
  );
}
