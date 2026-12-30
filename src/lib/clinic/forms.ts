import { FORM_TEXT_TYPES, type FormField, type FormRequirement } from "./enums";

/**
 * Which consent and intake forms an appointment still needs.
 *
 * Shown on the tile as red (something required is missing) or yellow (all
 * done). Nothing when no form applies.
 */
export type FormRule = {
  id: string;
  requirement: FormRequirement;
  expiresMonths: number | null;
  serviceIds: readonly string[];
};
export type FormAnswer = { formId: string; ticketId: string | null; createdAt: Date };

export type FormStatus = "none" | "missing" | "done";

export function formsNeeded(
  rules: readonly FormRule[],
  answers: readonly FormAnswer[],
  visit: { ticketId: string; serviceIds: readonly string[]; on: Date },
): Array<{ formId: string; done: boolean }> {
  return rules
    .filter(
      (rule) =>
        rule.requirement !== "none" && rule.serviceIds.some((id) => visit.serviceIds.includes(id)),
    )
    .map((rule) => {
      const mine = answers.filter((a) => a.formId === rule.id);
      if (rule.requirement === "every") {
        return { formId: rule.id, done: mine.some((a) => a.ticketId === visit.ticketId) };
      }
      if (rule.requirement === "first") return { formId: rule.id, done: mine.length > 0 };
      const cutoff = new Date(visit.on);
      cutoff.setUTCMonth(cutoff.getUTCMonth() - (rule.expiresMonths ?? 0));
      return { formId: rule.id, done: mine.some((a) => a.createdAt > cutoff) };
    });
}

export function formStatus(needed: ReadonlyArray<{ done: boolean }>): FormStatus {
  if (needed.length === 0) return "none";
  return needed.every((n) => n.done) ? "done" : "missing";
}

/** The ids of required questions left blank, so the form can point at them. */
export function unanswered(
  fields: readonly FormField[],
  answers: Readonly<Record<string, string | string[]>>,
): string[] {
  return fields
    .filter((f) => f.required && !FORM_TEXT_TYPES.includes(f.type))
    .filter((f) => {
      const value = answers[f.id];
      return Array.isArray(value) ? value.length === 0 : !value?.trim();
    })
    .map((f) => f.id);
}
