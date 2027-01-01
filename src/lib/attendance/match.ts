/**
 * Which staff member an attendance account is probably the same person as, by
 * name. Only a suggestion for the form: a link decides what somebody is paid,
 * so a person has to press the button.
 */
export function suggestStaff(
  attendees: readonly { id: string; fullName: string }[],
  staff: readonly { id: string; name: string }[],
): Map<string, string> {
  const key = (name: string) => name.trim().replace(/\s+/gu, " ").toLocaleLowerCase();
  const out = new Map<string, string>();
  for (const person of attendees) {
    const name = key(person.fullName);
    const same = staff.filter((s) => key(s.name) === name);
    // Two of either is a guess, not a match.
    if (same.length === 1 && attendees.filter((a) => key(a.fullName) === name).length === 1) out.set(person.id, same[0].id);
  }
  return out;
}
