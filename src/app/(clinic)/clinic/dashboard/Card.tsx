import Link from "next/link";
import type { ReactNode } from "react";

/** One block of the dashboard: its name in the middle of a grey bar over it. */
export function Card({ title, note, more, className = "", children }: { title: string; note?: string; more?: { href: string; label: string }; className?: string; children: ReactNode }) {
  return (
    <section className={`flex h-full min-w-0 flex-col border border-[#c6c6c6] bg-surface ${className}`}>
      <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-rule bg-[#f8f8f8] px-3 py-1.5">
        <span />
        <h2 className="text-center text-[0.9375rem]">{title}</h2>
        {more ? <Link href={more.href} className="justify-self-end text-xs text-accent hover:underline">{more.label}</Link> : <span />}
      </header>
      {note && <p className="px-4 pt-2 text-xs text-muted">{note}</p>}
      {children}
    </section>
  );
}
