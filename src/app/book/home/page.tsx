import { clinicFont } from "@/app/fonts/clinic";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { formatClock } from "@/lib/attendance/schedule";
import { clinicPath } from "@/lib/branches/ids";
import { websitePage } from "@/lib/dal/clinic/website";
import { normalisePhone } from "@/lib/clinic/phone";
import { formatMoney } from "@/lib/format/money";
import { Avatar } from "@/app/(clinic)/_ui/parts";
import { outline, primary } from "../_ui/look";
import { weekdayName } from "@/app/(clinic)/_ui/time";
import { Analytics } from "../_ui/Analytics";
import { clinicIn } from "../_ui/clinic";
import { brandStyle } from "../_ui/Frame";
import { Said } from "../_ui/Said";

export async function generateMetadata({ searchParams }: PageProps<"/book/home">): Promise<Metadata> {
  const [t, page] = await Promise.all([getTranslations(), clinicIn(searchParams).then(websitePage)]);
  if (!page) return { title: t("app.name"), robots: { index: false } };
  const { seoTitle, seoDescription, headline } = page.website;
  return { title: { absolute: seoTitle ?? page.name ?? t("app.name") }, description: seoDescription ?? headline ?? undefined, robots: { index: !page.preview } };
}

const FONTS = { modern: "", classic: "font-[Georgia,'Times_New_Roman',serif]", rounded: "font-[ui-rounded,'SF_Pro_Rounded','Nunito',var(--font-sans)]" } as const;

/** The clinic's website: one page, in the sections the owner switched on. */
export default async function HomePage({ searchParams }: PageProps<"/book/home">) {
  const page = await websitePage(await clinicIn(searchParams));
  if (!page) notFound();
  const to = (path: string) => clinicPath(path, page.own);
  const [t, locale] = [await getTranslations(), await getLocale()];
  const { website, team, gallery } = page;
  const brand = page.name ?? t("app.name");
  const whatsapp = page.phone && normalisePhone(page.phone);
  const days = (["1", "2", "3", "4", "5", "6", "7"] as const).filter(() => Object.keys(website.hours).length > 0);
  const contact = website.contact && (page.phone || page.clinics.length > 0 || page.address || days.length > 0 || website.instagram);
  const nav = [
    page.services.length > 0 && { href: "#services", label: t("clinic.web.services") },
    team.length > 0 && { href: "#team", label: t("clinic.web.team") },
    gallery.length > 0 && { href: "#gallery", label: t("clinic.web.gallery") },
    page.reviews && { href: "#reviews", label: t("clinic.nav.reviews") },
    contact && { href: "#contact", label: t("clinic.web.contact") },
  ].filter((n) => n !== false && n != null && n !== "") as Array<{ href: string; label: string }>;
  const book = website.booking && page.booking && <Link href={to("/book")} className={`${primary} min-h-12`}>{t("clinic.web.book")}</Link>;
  return (
    <main className={`${clinicFont.variable} clinic branded min-h-dvh ${FONTS[website.font]}`} style={brandStyle(page.color)}>
      <Analytics id={page.analyticsId} />
      {page.preview && <p className="bg-warning-soft px-4 py-2 text-center text-sm text-warning-ink">{t("clinic.web.preview")}</p>}
      <header className="sticky top-0 z-10 border-b border-rule bg-surface">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2.5">
          <span className="flex min-w-0 items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
            {page.logo && <img src={page.logo} alt="" className="h-10 max-w-32 shrink-0 object-contain" />}
            <span className="truncate font-semibold">{brand}</span>
          </span>
          <nav className="hidden gap-5 text-sm md:flex" aria-label={brand}>{nav.map((n) => <a key={n.href} href={n.href} className="hover:underline">{n.label}</a>)}</nav>
          {website.booking && page.booking && <Link href={to("/book")} className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-accent">{t("clinic.web.book")}</Link>}
        </div>
      </header>
      <section className="bg-accent-soft">
        <div className="mx-auto max-w-5xl px-4 py-14 sm:py-24">
          <h1 className="max-w-2xl text-3xl leading-tight font-semibold text-balance sm:text-5xl">{website.headline ?? brand}</h1>
          {website.about && <p className="mt-4 max-w-2xl whitespace-pre-line sm:text-lg">{website.about}</p>}
          <div className="mt-6 flex flex-wrap gap-3">{book}{page.gifts && <Link href={to("/book/gift-cards")} className={`${outline} min-h-12`}>{t("clinic.nav.giftCards")}</Link>}</div>
        </div>
      </section>
      <div className="mx-auto flex max-w-5xl flex-col gap-14 px-4 py-14">
        {page.services.length > 0 && (
          <section id="services" className="scroll-mt-20">
            <h2 className="mb-4 text-2xl font-semibold">{t("clinic.web.services")}</h2>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {page.services.map((s) => (
                <li key={s.id} className="rounded-xl border border-rule bg-surface p-5">
                  <p className="text-lg font-semibold">{s.name}</p>
                  <p className="tabular text-sm text-muted">{[t("clinic.minutes", { n: s.minutes }), s.price != null && formatMoney(s.price)].filter(Boolean).join(" · ")}</p>
                  {s.description && <p className="mt-2 text-sm">{s.description}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {team.length > 0 && (
          <section id="team" className="scroll-mt-20">
            <h2 className="mb-4 text-2xl font-semibold">{t("clinic.web.team")}</h2>
            <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {team.map((e) => (
                <li key={e.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
                  {e.photo ? <img src={`/book/image/${e.photo}`} alt="" className="mb-3 aspect-square w-32 rounded-full object-cover" /> : <span className="mb-3 block"><Avatar name={e.name} size="lg" /></span>}
                  <p className="font-semibold">{e.name}</p>
                  {e.title && <p className="text-sm text-muted">{e.title}</p>}
                  {e.bio && <p className="mt-1.5 text-sm">{e.bio}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {gallery.length > 0 && (
          <section id="gallery" className="scroll-mt-20">
            <h2 className="mb-4 text-2xl font-semibold">{t("clinic.web.gallery")}</h2>
            <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
              {gallery.map((g) => <li key={g.id}><img src={`/book/image/${g.id}`} alt={g.caption ?? ""} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />{g.caption && <p className="mt-1 text-sm text-muted">{g.caption}</p>}</li>)}
            </ul>
          </section>
        )}
        {page.reviews && (
          <section id="reviews" className="scroll-mt-20">
            <h2 className="mb-4 text-2xl font-semibold">{t("clinic.web.saidAbout", { name: brand })}</h2>
            <Said said={page.reviews} />
          </section>
        )}
        {contact && (
          <section id="contact" className="grid grid-cols-1 scroll-mt-20 gap-8 sm:grid-cols-2">
            <div>
              <h2 className="mb-4 text-2xl font-semibold">{t("clinic.web.contact")}</h2>
              {page.clinics.length > 0 ? (
                <ul className="mb-3 flex flex-col gap-4">
                  {page.clinics.map((c) => (
                    <li key={c.id}>
                      <p className="font-semibold">{c.name}</p>
                      {c.address && <p className="whitespace-pre-line">{c.address}</p>}
                      {c.phone && c.phone !== page.phone && <p className="tabular text-sm text-muted">{c.phone}</p>}
                      {c.online && website.booking && page.booking && <Link href={`/book?clinic=${c.id}`} className="inline-flex min-h-11 items-center font-medium text-accent underline">{t("clinic.web.book")}</Link>}
                    </li>
                  ))}
                </ul>
              ) : page.address && <p className="whitespace-pre-line">{page.address}</p>}
              {website.mapUrl && <p><a href={website.mapUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-medium text-accent underline">{t("clinic.web.map")}</a></p>}
              {page.phone && <p><a href={`tel:${page.phone.replace(/[^\d+]/gu, "")}`} className="tabular inline-flex min-h-11 items-center font-medium text-accent underline">{page.phone}</a></p>}
              {whatsapp && <p><a href={`https://wa.me/${whatsapp.replace("+", "")}`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-medium text-accent underline">{t("clinic.web.whatsapp")}</a></p>}
              {website.instagram && <p><a href={`https://www.instagram.com/${website.instagram}/`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-medium text-accent underline">@{website.instagram}</a></p>}
            </div>
            {days.length > 0 && (
              <div>
                <h2 className="mb-4 text-2xl font-semibold">{t("clinic.web.hours")}</h2>
                <dl className="tabular max-w-xs">
                  {days.map((d) => { const h = website.hours[d]; return <div key={d} className="flex justify-between gap-4 border-b border-rule py-2"><dt>{weekdayName(Number(d), locale, "long")}</dt><dd className={h ? "" : "text-muted"}>{h ? `${formatClock(h.start)} - ${formatClock(h.end)}` : t("clinic.web.closed")}</dd></div>; })}
                </dl>
              </div>
            )}
          </section>
        )}
      </div>
      <footer className="border-t border-rule bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-muted">
          <span>{brand}</span>
          <span className="flex flex-wrap gap-4">
            {page.accounts && <Link href={to("/book/account")} className="inline-flex min-h-11 items-center hover:underline">{t("clinic.account.signIn")}</Link>}
            {page.gifts && <Link href={to("/book/gift-cards/balance")} className="inline-flex min-h-11 items-center hover:underline">{t("clinic.gift.checkBalance")}</Link>}
          </span>
        </div>
      </footer>
    </main>
  );
}
