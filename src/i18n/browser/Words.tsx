"use client";

import dynamic from "next/dynamic";
import type { ComponentProps, ReactNode } from "react";
import type { NextIntlClientProvider } from "next-intl";
import type { Locale } from "../config";

/**
 * Gives the browser its translations as a file it keeps, not as part of the page.
 *
 * The catalogue is about 330 KB. Handed to the provider as a prop by the root
 * layout, it was written out again into every page and into the answer to every
 * save, which was most of what the server did and most of what a phone had to
 * download and read. As a chunk of its own it is fetched once per language and
 * version, and the browser's cache has it from then on.
 *
 * `dynamic`, not `lazy`: it puts the chunk's address in the page's head, so the
 * first visit does not wait for a second round trip to find out it needs one.
 */
type Given = Omit<ComponentProps<typeof NextIntlClientProvider>, "messages" | "locale"> & { children: ReactNode };

const Indonesian = dynamic<Given>(() => import("./id"));
const English = dynamic<Given>(() => import("./en"));

export function Words({ locale, ...given }: Given & { locale: Locale }) {
  return locale === "en" ? <English {...given} /> : <Indonesian {...given} />;
}
