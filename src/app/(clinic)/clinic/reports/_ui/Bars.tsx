import type { ExportTable } from "@/lib/reports/export-file";
import { Panel } from "../../../_ui/parts";
import { shower } from "./ReportTable";

/**
 * A run of days, hours or months as columns on one scale. Every column says its
 * own figure on hover, and the table underneath has them all.
 */
export async function Bars({ table, title, at }: { table: ExportTable; title: string; /** Which column is drawn. */ at: number }) {
  const show = await shower();
  const points = table.rows.map((row) => ({ label: show(row[0], table.columns[0].format), value: Number(row[at] ?? 0) }));
  if (at < 0 || points.length < 2 || points.length > 92) return null;
  const top = Math.max(1, ...points.map((p) => p.value));
  const labels = points.length <= 12 ? points.map((_, i) => i) : [0, Math.floor((points.length - 1) / 2), points.length - 1];
  return (
    <Panel title={title} className="print:hidden">
      <div className="px-5 pt-4 pb-4">
        <div className="flex h-44 items-end gap-[2px] border-b border-rule">
          {points.map((p, i) => (
            <div key={i} title={`${p.label}: ${show(p.value, "money")}`} className="group relative flex h-full min-w-0 flex-1 items-end justify-center">
              <div className="w-full max-w-10 rounded-t bg-accent group-hover:brightness-110" style={{ height: `${Math.max(p.value > 0 ? 1 : 0, (Math.max(0, p.value) / top) * 100)}%` }} />
            </div>
          ))}
        </div>
        <div className={`mt-1.5 flex text-xs text-muted ${points.length <= 12 ? "gap-[2px]" : "justify-between"}`}>
          {labels.map((i) => <span key={i} className={points.length <= 12 ? "min-w-0 flex-1 truncate text-center" : ""}>{points[i].label}</span>)}
        </div>
      </div>
    </Panel>
  );
}
