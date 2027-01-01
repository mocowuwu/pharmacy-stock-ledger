import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Icon } from "@/app/(clinic)/_ui/icons";

/** Which clinic to come to, or to buy a gift card from. Asked first: the services, the people and the free times are that clinic's own. */
export async function ClinicPick({ clinics, brand, service = null, gift = false }: { clinics: Array<{ id: string; name: string; address: string | null; phone: string | null }>; brand: string; service?: string | null; gift?: boolean }) {
  const t = await getTranslations();
  return (
    <>
      {gift ? <h1 className="text-xl leading-snug">{t("clinic.gift.title", { name: brand })}</h1> : <h1 className="text-xl leading-snug">{t("clinic.public.bookingWith")}{" "}<span className="block font-semibold">{brand}</span></h1>}
      <h2 className="mt-6 mb-2.5 text-lg font-semibold">{t(gift ? "clinic.gift.whichClinic" : "clinic.public.whichClinic")}</h2>
      <ul className="flex flex-col gap-3 pb-10">
        {clinics.map((c) => (
          <li key={c.id}>
            <Link href={`${gift ? "/book/gift-cards" : "/book"}?${new URLSearchParams({ clinic: c.id, ...(service && { service }) })}`} className="flex w-full items-center gap-3 rounded-xl border border-rule bg-surface px-4 py-3.5 hover:border-accent">
              <Icon name="pin" size={24} className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1"><span className="block font-semibold">{c.name}</span>{c.address && <span className="block text-sm whitespace-pre-line text-muted">{c.address}</span>}{c.phone && <span className="tabular block text-sm text-muted">{c.phone}</span>}</span>
              <Icon name="right" size={22} className="shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
