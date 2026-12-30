import type { LineKind } from "@/lib/clinic/enums";

/** Credit has no name of its own, and a gift card's name is only its code. */
export function lineName(
  t: (key: string, values?: Record<string, string>) => string,
  line: { kind: LineKind; name: string },
): string {
  if (line.kind === "credit") return t("clinic.line.credit");
  if (line.kind === "gift_card") return t("clinic.line.giftCard", { code: line.name });
  return line.name;
}
