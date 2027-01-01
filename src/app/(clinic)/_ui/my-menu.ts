import "server-only";

import { cache } from "react";
import { getDb } from "@/db";
import type { ActiveSession } from "@/lib/auth/session";
import { loadSettings } from "@/lib/clinic/book";
import { readOptions } from "@/lib/clinic/options";
import { moduleFlags } from "@/lib/catalogue/modules";
import { myClock } from "@/lib/dal/clock";
import { getSettings } from "@/lib/dal/settings";
import { myNav, splitNav } from "./nav";

/** The menu of whoever is signed in, and where they start: the first icon in their own bar. */
export const myMenu = cache(async (session: ActiveSession) => {
  const [settings, own, clock] = [await getSettings(), await loadSettings(await getDb(), session.branch.id), await myClock(session)];
  const flags = moduleFlags(settings);
  const entries = session.user.kind === "attendee" ? [] : myNav(session.grant, flags, clock != null);
  const { main, more } = splitNav(entries, readOptions(own.options).navigation.bar);
  return { main, more, settings, flags, clock, home: main[0]?.href ?? "/clinic/app" };
});
