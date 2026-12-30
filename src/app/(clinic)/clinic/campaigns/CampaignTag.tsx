import { useTranslations } from "next-intl";
import type { campaigns } from "@/db/schema";

type Status = (typeof campaigns.$inferSelect)["status"];
const TONE: Record<Status, string> = {
  draft: "bg-surface-2 text-muted", scheduled: "bg-notice-soft text-notice", active: "bg-accent-soft text-accent",
  done: "bg-surface-2 text-foreground", cancelled: "bg-critical-soft text-critical",
};
export function CampaignTag({ status }: { status: Status }) {
  const t = useTranslations();
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[status]}`}>{t(`clinic.campaign.status.${status}`)}</span>;
}
