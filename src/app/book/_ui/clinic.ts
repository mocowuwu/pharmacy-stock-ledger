import { isUuid } from "@/lib/format/ids";

/** The clinic an address names, if it names one. */
export async function clinicIn(searchParams: Promise<Record<string, string | string[] | undefined>>): Promise<string | undefined> {
  const { clinic } = await searchParams;
  return typeof clinic === "string" && isUuid(clinic) ? clinic : undefined;
}
