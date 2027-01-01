import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { clinicPath } from "@/lib/branches/ids";
import type { ClientVisit } from "@/lib/clinic/portal";
import { accountPage } from "@/lib/dal/clinic/portal";
import { formatMoney } from "@/lib/format/money";
import { primary } from "../_ui/look";
import { longDay } from "@/app/(clinic)/_ui/time";
import { clinicIn } from "../_ui/clinic";
import { Frame, Notice } from "../_ui/Frame";
import { MyDetails, SignIn, SignOut } from "./Account";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.account.title"), robots: { index: false } };
}

export default async function AccountPage({ searchParams }: PageProps<"/book/account">) {
  const wanted = await clinicIn(searchParams);
  const [t, locale, page] = [await getTranslations(), await getLocale(), await accountPage(wanted)];
  const { clinic } = page;
  const list = (visits: ClientVisit[], none: string) =>
    visits.length === 0 ? <p className="rounded-xl border border-rule bg-surface p-4 text-sm text-muted">{none}</p> : (
      <ul className="flex flex-col gap-2">
        {visits.map((v) => (
          <li key={v.id}>
            <Link href={`/book/account/visits/${v.id}`} className="block rounded-xl border border-rule bg-surface px-4 py-3 hover:border-accent">
              <span className="tabular block font-semibold">{v.day && longDay(v.day, locale)}{v.time && `, ${v.time}`}</span>
              <span className="block text-sm text-muted">{[v.services.join(", "), v.employees.join(", ")].filter(Boolean).join(" · ")}</span>
              {v.status === "requested" && <span className="block text-sm font-medium text-warning-ink">{t("clinic.status.requested")}</span>}
              {v.forms.length > 0 && <span className="block text-sm font-medium text-accent">{t("clinic.visit.formsWaiting", { n: v.forms.length })}</span>}
            </Link>
          </li>
        ))}
      </ul>
    );
  return (
    <Frame brand={clinic.name ?? t("app.name")} logo={clinic.logo} color={clinic.options.site.color} action={page.on && page.me ? <SignOut /> : undefined}>
      {!page.on ? <Notice title={t("clinic.errors.accounts_off")} /> : !page.me ? <SignIn mail={page.mail} phone={clinic.phone} clinic={wanted ?? null} /> : (
        <div className="flex flex-col gap-6 pb-10">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold">{t("clinic.public.welcomeBack", { name: page.me.firstName })}</h1>
            {clinic.bookingOn && <Link href={clinicPath("/book", clinic.own)} className={primary}>{t("clinic.account.book")}</Link>}
          </div>
          {(page.points != null || page.balance !== 0) && (
            <dl className="grid grid-cols-2 gap-3">
              {page.points != null && <div className="rounded-xl border border-rule bg-surface p-4"><dt className="text-sm text-muted">{t("clinic.account.points")}</dt><dd className="tabular text-xl font-semibold">{page.points}</dd></div>}
              {page.balance !== 0 && <div className="rounded-xl border border-rule bg-surface p-4"><dt className="text-sm text-muted">{t(page.balance > 0 ? "clinic.account.credit" : "clinic.account.owes")}</dt><dd className="tabular text-xl font-semibold">{formatMoney(Math.abs(page.balance))}</dd></div>}
            </dl>
          )}
          <section><h2 className="mb-2 text-lg font-semibold">{t("clinic.account.upcoming")}</h2>{list(page.upcoming, t("clinic.account.noUpcoming"))}</section>
          <section><h2 className="mb-2 text-lg font-semibold">{t("clinic.account.past")}</h2>{list(page.past, t("clinic.account.noPast"))}</section>
          <MyDetails me={page.me} />
        </div>
      )}
    </Frame>
  );
}
