"use client";

import { useOptimistic, useTransition } from "react";
import { useTranslations } from "next-intl";
import { iconButton, plain } from "../../../_ui/styles";
import { Icon } from "../../../_ui/icons";
import { starReportAction } from "../../actions";

/** Keeps a report under Favorites, for the person pressing it. `words` says so beside the star. */
export function Star({ report, name, on, words = false }: { report: string; name: string; on: boolean; words?: boolean }) {
  const t = useTranslations();
  const [, start] = useTransition();
  const [starred, show] = useOptimistic(on);
  return (
    <button
      type="button" aria-pressed={starred} aria-label={t(starred ? "clinic.report.unstar" : "clinic.report.star", { name })}
      onClick={() => start(async () => { show(!starred); await starReportAction(report, !starred); })}
      className={words ? plain : `${iconButton} ${starred ? "text-accent" : ""}`}
    >
      <Icon name="star" className={starred ? "fill-current" : ""} />{words && t(starred ? "clinic.report.removeStar" : "clinic.report.addStar")}
    </button>
  );
}
