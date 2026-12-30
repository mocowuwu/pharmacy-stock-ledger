"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { newestRequestAction } from "../clinic/actions";
import { Icon } from "./icons";
import { iconButton } from "./styles";

const SEEN = "clinic.requests.seen";
const seen = () => { try { return localStorage.getItem(SEEN) ?? ""; } catch { return ""; } };

/** Says so when somebody asks for a time online, on whatever clinic screen is open. Once per request, on each computer. */
export function RequestAlert() {
  const t = useTranslations();
  const path = usePathname();
  const router = useRouter();
  const [news, setNews] = useState<{ count: number; newest: string } | null>(null);
  const onList = path.startsWith("/clinic/requests");
  useEffect(() => {
    let live = true;
    const look = async () => {
      if (document.hidden) return;
      const r = await newestRequestAction();
      if (!live || !r.ok) return;
      const { count, newest } = r.data;
      if (!newest || newest <= seen()) return setNews(null);
      if (onList) { localStorage.setItem(SEEN, newest); router.refresh(); return; }
      setNews({ count, newest });
    };
    void look();
    const timer = setInterval(() => void look(), 60_000);
    return () => { live = false; clearInterval(timer); };
  }, [onList, router]);
  if (!news || onList) return null;
  const done = () => { localStorage.setItem(SEEN, news.newest); setNews(null); };
  return (
    <div role="status" className="fixed top-3 right-3 left-3 z-40 flex items-center gap-3 rounded-lg border border-accent bg-surface py-1 pr-1 pl-4 text-sm shadow-[var(--shadow-pop)] sm:left-auto sm:w-96 print:hidden">
      <Icon name="bell" size={20} className="text-accent" />
      <span className="flex-1 py-2">{t("clinic.request.alert", { n: news.count })} <Link href="/clinic/requests" onClick={done} className="font-medium text-accent hover:underline">{t("clinic.request.alertOpen")}</Link></span>
      <button type="button" className={iconButton} aria-label={t("clinic.close")} onClick={done}><Icon name="close" size={18} /></button>
    </div>
  );
}
