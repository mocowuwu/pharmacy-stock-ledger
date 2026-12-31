import type { ReactNode } from "react";
import { Strip } from "./parts";

/** The name of one page inside a section that has its own side menu, and under it the grey strip with what can be done there. */
export function Head({ title, hint, end, children }: { title: ReactNode; hint?: ReactNode; end?: ReactNode; children?: ReactNode }) {
  return (
    <>
      <div className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-0.5 border-b border-rule px-4 py-2.5 sm:px-6 print:hidden">
        <h2 className="text-lg leading-tight">{title}</h2>
        {hint && <p className="text-sm text-muted">{hint}</p>}
      </div>
      {(children || end) && <Strip end={end}>{children}</Strip>}
    </>
  );
}
