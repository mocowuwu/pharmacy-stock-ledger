"use client";

import { useTranslations } from "next-intl";
import { Icon } from "./icons";

/** One to five, as radio buttons a keyboard and a thumb can both work. */
export function StarPicker({ value, onChange, size = 36 }: { value: number; onChange: (stars: number) => void; size?: number }) {
  const t = useTranslations();
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">{t("clinic.review.howMany")}</legend>
      <div className="flex">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="flex h-12 w-12 cursor-pointer items-center justify-center rounded-full has-focus-visible:outline-2 has-focus-visible:outline-accent">
            <input type="radio" name="stars" className="sr-only" checked={value === n} onChange={() => onChange(n)} aria-label={t("clinic.review.stars", { n })} />
            <Icon name="star" size={size} className={n <= value ? "fill-accent text-accent" : "text-faint"} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
