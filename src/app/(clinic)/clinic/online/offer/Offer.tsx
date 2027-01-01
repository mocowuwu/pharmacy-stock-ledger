"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { onlineOffer } from "@/lib/dal/clinic/site";
import { saveOnlineOfferAction } from "../../actions";
import { Check } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { SaveLine } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";
import { iconButton } from "../../../_ui/styles";

type OfferData = Awaited<ReturnType<typeof onlineOffer>>;
const moved = <T,>(list: T[], from: number, by: number): T[] => {
  const to = from + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
};

/** What clients may book and with whom, in the order they see it. The order is the clinic's everywhere else too. */
export function Offer({ offer, byName }: { offer: OfferData; byName: boolean }) {
  const t = useTranslations();
  const [data, setData] = useState(offer);
  const [dirty, setDirty] = useState(false);
  const put = (next: OfferData) => { setData(next); setDirty(true); };
  const arrows = (name: string, at: number, of: number, move: (by: number) => void): ReactNode => (
    <span className="flex shrink-0">
      <button type="button" className={iconButton} disabled={at === 0} aria-label={t("clinic.site.moveUp", { name })} onClick={() => move(-1)}><Icon name="up" size={18} /></button>
      <button type="button" className={iconButton} disabled={at === of - 1} aria-label={t("clinic.site.moveDown", { name })} onClick={() => move(1)}><Icon name="down" size={18} /></button>
    </span>
  );
  return (
    <>
      <p className="text-sm">{t("clinic.site.offerHint")}</p>
      {data.categories.map((c, ci) => {
        const services = (next: typeof c.services) => put({ ...data, categories: data.categories.map((x) => (x.id === c.id ? { ...x, services: next } : x)) });
        return (
          <Panel key={c.id} title={c.name} actions={arrows(c.name, ci, data.categories.length, (by) => put({ ...data, categories: moved(data.categories, ci, by) }))}>
            <ul className="px-5 pb-3">
              {c.services.map((s, si) => (
                <li key={s.id} className="flex items-center justify-between gap-2">
                  <Check checked={s.online} onChange={(online) => services(c.services.map((x) => (x.id === s.id ? { ...x, online } : x)))}>{s.name}</Check>
                  {arrows(s.name, si, c.services.length, (by) => services(moved(c.services, si, by)))}
                </li>
              ))}
              {c.services.length === 0 && <li className="py-2 text-sm text-muted italic">{t("clinic.service.none")}</li>}
            </ul>
          </Panel>
        );
      })}
      <Panel title={t("clinic.nav.employees")}>
        <ul className="px-5 pb-3">
          {data.people.map((p, i) => (
            <li key={p.id} className="flex items-center justify-between gap-2">
              <Check checked={p.online} onChange={(online) => put({ ...data, people: data.people.map((x) => (x.id === p.id ? { ...x, online } : x)) })}>{p.name}</Check>
              {!byName && arrows(p.name, i, data.people.length, (by) => put({ ...data, people: moved(data.people, i, by) }))}
            </li>
          ))}
        </ul>
      </Panel>
      <SaveLine
        dirty={dirty} onSaved={() => setDirty(false)}
        save={() => saveOnlineOfferAction({
          categoryIds: data.categories.map((c) => c.id), services: data.categories.flatMap((c) => c.services.map((s) => ({ id: s.id, online: s.online }))), people: data.people.map((p) => ({ id: p.id, online: p.online })),
        })}
      />
    </>
  );
}
