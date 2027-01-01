/** The two halves of memberships: who has one, and what there is to have. */
export function membershipTabs(t: (key: string) => string, manage: boolean) {
  return [
    { href: "/clinic/memberships", label: t("clinic.membership.members") },
    ...(manage ? [{ href: "/clinic/memberships/plans", label: t("clinic.membership.plans") }] : []),
  ];
}

const TONE: Record<string, string> = {
  active: "bg-accent-soft text-accent",
  expiring: "bg-warning-soft text-warning-ink",
  ending: "bg-warning-soft text-warning-ink",
  overdue: "bg-critical-soft text-critical",
  paused: "bg-surface-2 text-foreground",
  ended: "bg-surface-2 text-muted",
};
export function StateTag({ state, label }: { state: string; label: string }) {
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${TONE[state] ?? "bg-surface-2 text-muted"}`}>{label}</span>;
}
