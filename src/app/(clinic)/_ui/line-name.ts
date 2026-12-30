import type { LineKind } from "@/lib/clinic/enums";

/** What a line is called: credit has no name of its own, a gift card only a code. */
export function lineName(
  t: (key: string, values?: Record<string, string>) => string,
  line: { kind: LineKind; name: string },
): string {
  if (line.kind === "credit") return t("clinic.line.credit");
  if (line.kind === "gift_card") return t("clinic.line.giftCard", { code: line.name });
  if (line.kind === "membership") return t("clinic.line.membershipNamed", { name: line.name });
  return line.name;
}
