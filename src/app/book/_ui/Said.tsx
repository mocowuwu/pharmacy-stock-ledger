import { getLocale, getTranslations } from "next-intl/server";
import { Icon } from "@/app/(clinic)/_ui/icons";
import type { ShownReviews } from "@/lib/dal/clinic/website";
import { formatDate } from "@/lib/format/date";

/** What clients said, with the average over everybody who answered. */
export async function Said({ said }: { said: ShownReviews }) {
  const [t, locale] = [await getTranslations(), (await getLocale()) as "id" | "en"];
  return (
    <>
      <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1"><Stars n={Math.round(said.average)} label={t("clinic.review.average", { n: said.average })} /><span className="tabular font-semibold">{said.average.toFixed(1)}</span><span className="text-sm text-muted">{t("clinic.review.outOf", { n: said.count })}</span></p>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {said.rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 rounded-xl border border-rule bg-surface p-5">
            <Stars n={r.stars} label={t("clinic.review.stars", { n: r.stars })} />
            {r.comment && <p className="whitespace-pre-line">{r.comment}</p>}
            <p className="mt-auto text-sm text-muted">{r.name} · {formatDate(r.at, locale)}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

function Stars({ n, label }: { n: number; label: string }) {
  return (
    <span role="img" aria-label={label} className="flex">
      {[1, 2, 3, 4, 5].map((i) => <Icon key={i} name="star" size={18} className={i <= n ? "fill-accent text-accent" : "text-faint"} />)}
    </span>
  );
}
