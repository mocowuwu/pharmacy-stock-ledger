"use client";

import type { ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import messages from "../messages/id.json";

export default function Words(given: Omit<ComponentProps<typeof NextIntlClientProvider>, "messages" | "locale">) {
  return <NextIntlClientProvider locale="id" messages={messages} {...given} />;
}
