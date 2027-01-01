"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { inputBase } from "@/app/(clinic)/_ui/form";
import type { ImageKind } from "@/lib/clinic/enums";
import { addImageAction, removeImageAction } from "../clinic/actions";
import type { Failure } from "../clinic/result";
import { Icon } from "./icons";
import { Refusal } from "./parts";
import { iconButton, outline } from "./styles";
import { smaller } from "./pictures";

export type Picture = { id: string; caption: string | null };

/** The clinic's own pictures of one kind. They are public the moment they are added, and the hint says so. */
export function PictureField({ kind, ownerId, pictures, label, hint, max = 1, captions = false }: {
  kind: ImageKind; ownerId?: string; pictures: Picture[]; label: string; hint?: string; max?: number; captions?: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [caption, setCaption] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const add = (files: FileList | null) => start(async () => {
    for (const file of [...(files ?? [])].slice(0, max)) {
      const body = new FormData();
      body.set("kind", kind);
      if (ownerId) body.set("ownerId", ownerId);
      if (caption.trim()) body.set("caption", caption.trim());
      body.set("picture", await smaller(file, 1_000_000, 1600));
      const r = await addImageAction(body);
      setFailure(r.ok ? null : r);
      if (!r.ok) break;
    }
    setCaption("");
    router.refresh();
  });
  return (
    <fieldset>
      <legend className="text-sm font-medium">{label}</legend>
      {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      <ul className="mt-2 flex flex-wrap gap-3">
        {pictures.map((p) => (
          <li key={p.id} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
            <img src={`/book/image/${p.id}`} alt={p.caption ?? ""} className="h-24 w-24 rounded border border-line bg-surface-2 object-contain" />
            {p.caption && <span className="block max-w-24 truncate text-xs text-muted">{p.caption}</span>}
            <button type="button" className={`${iconButton} absolute -top-3 -right-3 border border-rule bg-surface`} disabled={busy} aria-label={t("clinic.picture.remove")} onClick={() => start(async () => { const r = await removeImageAction(p.id); setFailure(r.ok ? null : r); router.refresh(); })}><Icon name="close" size={18} /></button>
          </li>
        ))}
      </ul>
      {(max === 1 || pictures.length < max) && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {captions && <input value={caption} maxLength={200} onChange={(e) => setCaption(e.target.value)} placeholder={t("clinic.picture.caption")} aria-label={t("clinic.picture.caption")} className={`min-w-0 flex-1 basis-48 ${inputBase}`} />}
          <label className={`${outline} cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-accent`}>
            <Icon name="camera" size={18} /> {t(busy ? "clinic.picture.sending" : max === 1 && pictures.length ? "clinic.picture.replace" : "clinic.picture.add")}
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple={max > 1} disabled={busy} className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          </label>
        </div>
      )}
      <Refusal failure={failure} />
    </fieldset>
  );
}
