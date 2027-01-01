"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { newestRequestAction } from "../clinic/actions";
import { Icon } from "./icons";
import { iconButton } from "./styles";

const KEY = "clinic.requests.seen";
const seen = (clinic: string) => { try { return localStorage.getItem(`${KEY}.${clinic}`) ?? ""; } catch { return ""; } };
const see = (clinic: string, newest: string) => { try { localStorage.setItem(`${KEY}.${clinic}`, newest); } catch { /* private browsing: it is said again */ } };

/** Says so when somebody asks for a time online, on whatever clinic screen is open. Once per request, on each computer; each clinic has its own requests. */
export function RequestAlert({ clinic }: { clinic: string }) {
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
      if (!newest || newest <= seen(clinic)) return setNews(null);
      if (onList) { see(clinic, newest); router.refresh(); return; }
      setNews({ count, newest });
    };
    void look();
    const timer = setInterval(() => void look(), 60_000);
    return () => { live = false; clearInterval(timer); };
  }, [onList, router, clinic]);
  if (!news || onList) return null;
  const done = () => { see(clinic, news.newest); setNews(null); };
  return (
    <div role="status" className="fixed top-3 right-3 left-3 z-40 flex items-center gap-3 rounded-lg border border-accent bg-surface py-1 pr-1 pl-4 text-sm shadow-[var(--shadow-pop)] sm:left-auto sm:w-96 print:hidden">
      <Icon name="bell" size={20} className="text-accent" />
      <span className="flex-1 py-2">{t("clinic.request.alert", { n: news.count })} <Link prefetch={false} href="/clinic/requests" onClick={done} className="font-medium text-accent hover:underline">{t("clinic.request.alertOpen")}</Link></span>
      <button type="button" className={iconButton} aria-label={t("clinic.close")} onClick={done}><Icon name="close" size={18} /></button>
    </div>
  );
}
