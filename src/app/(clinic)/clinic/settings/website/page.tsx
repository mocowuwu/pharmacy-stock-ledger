import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { clinicLook, listImages, onlineOffer } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { Panel } from "../../../_ui/parts";
import { PictureField } from "../../../_ui/PictureField";
import { WebsiteSettings } from "./WebsiteSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.website") };
}

export default async function WebsiteSettingsPage() {
  const session = await requirePermission("clinic.manage");
  const [t, options, pictures, offer, { own }] = await Promise.all([getTranslations(), readClinicOptions(), listImages(["logo", "gallery", "category"]), onlineOffer(), clinicLook(session.branch.id)]);
  const services = offer.categories.flatMap((c) => c.services).filter((s) => s.online).map((s) => ({ id: s.id, name: s.name }));
  return (
    <>
        <div id="pictures" className="scroll-mt-28">
          <Panel title={t("clinic.picture.title")}>
            <div className="flex flex-col gap-6 px-5 pt-1 pb-5">
              <p className="text-sm text-muted">{t("clinic.picture.public")}</p>
              <PictureField kind="logo" pictures={pictures.filter((p) => p.kind === "logo")} label={t("clinic.picture.logo")} hint={t("clinic.picture.logoHint")} />
              <PictureField kind="gallery" max={8} captions pictures={pictures.filter((p) => p.kind === "gallery")} label={t("clinic.web.gallery")} hint={t("clinic.picture.galleryHint", { max: 8 })} />
              <details>
                <summary className="min-h-11 cursor-pointer content-center text-sm font-medium text-accent">{t("clinic.picture.categories")}</summary>
                <div className="flex flex-col gap-4 pt-2">
                  {offer.categories.map((c) => <PictureField key={c.id} kind="category" ownerId={c.id} pictures={pictures.filter((p) => p.kind === "category" && p.ownerId === c.id)} label={c.name} />)}
                </div>
              </details>
            </div>
          </Panel>
        </div>
        <WebsiteSettings clinic={own} initial={options.website} services={services} address={options.site.address} />
    </>
  );
}
