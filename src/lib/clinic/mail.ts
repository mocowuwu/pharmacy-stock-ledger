import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clinicImages, settings } from "@/db/schema";
import { clinicCards, clinicTitle } from "@/lib/branches/branches";
import { isConfigured, sendMail, type Mail, type MailConfig } from "@/lib/digest/send";
import { loadOptions } from "./options";
import { imagesIn, toHtml, toPlain } from "./words";

/**
 * Email from the clinic, through the mailbox the owner set up for the
 * pharmacy. `sendMail` decides whether anything leaves at all: with no mailbox
 * it writes a preview, and on the hosted demo it refuses.
 */
export async function mailSetup(db: Database, branchId?: string | null) {
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  const { site } = await loadOptions(db);
  const clinics = await clinicCards(db);
  // With one clinic there is nothing to tell apart, and every message reads as it always has.
  const at = clinics.length > 1 ? clinics.find((c) => c.id === branchId) : undefined;
  const brand = row?.businessName || "Clinic";
  const config: MailConfig = {
    host: row?.smtpHost ?? null, port: row?.smtpPort ?? 587, user: row?.smtpUser ?? null,
    password: row?.smtpPassword ?? null, from: row?.smtpFrom ?? null, secure: row?.smtpSecure ?? false,
  };
  return {
    config, configured: isConfigured(config), brand,
    /** What the words call the clinic: the business, and which clinic of it when the message is about one of several. */
    clinic: clinicTitle(brand, at?.name),
    /** Where to come, said only when there is more than one place it could be. */
    place: at ? [at.name, at.address].filter(Boolean).join(", ") : "",
    address: at ? at.address : (row?.businessAddress ?? null), phone: at?.phone ?? row?.businessPhone ?? null,
    locale: (row?.receiptLocale ?? "id") as "id" | "en", color: site.color, site: site.address,
  };
}
export type MailSetup = Awaited<ReturnType<typeof mailSetup>>;

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const FONT = "-apple-system,Segoe UI,Roboto,sans-serif";

/** The frame round a message: the clinic's name or logo above, the small print below. */
export function frame(brand: string, inner: string, footer: string | null, look: { color: string; logo?: string | null }): string {
  const small = footer
    ? `<p style="margin:16px 4px 0;font:400 12px/1.5 ${FONT};color:#6f6885">${escape(footer).replace(/https:\/\/[^\s<]+/gu, (url) => `<a href="${url}" style="color:#6f6885">${url}</a>`).replaceAll("\n", "<br>")}</p>`
    : "";
  const head = look.logo
    ? `<img src="${escape(look.logo)}" alt="${escape(brand)}" style="display:block;max-height:56px;max-width:220px;margin:0 4px 12px">`
    : `<p style="margin:0 4px 12px;font:600 17px/1.3 ${FONT};color:#231f33">${escape(brand)}</p>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;padding:24px 12px;background:#f5f3fa"><div style="max-width:560px;margin:0 auto">${head}<div style="padding:24px 24px 8px;border:1px solid #e3deee;border-top:3px solid ${look.color};border-radius:12px;background:#ffffff">${inner}</div>${small}</div></body></html>`;
}

/** Plain words in a plain frame, with whatever pictures they name attached. */
export async function composeMail(
  db: Database, setup: Pick<MailSetup, "brand" | "color">, mail: { to: string; subject: string; text: string; footer?: string | null },
): Promise<Mail> {
  const named = imagesIn(mail.text);
  const pictures = await db
    .select()
    .from(clinicImages)
    .where(and(isNull(clinicImages.removedAt), named.length ? inArray(clinicImages.id, named) : eq(clinicImages.kind, "logo")));
  const [logo] = named.length
    ? await db.select().from(clinicImages).where(and(eq(clinicImages.kind, "logo"), isNull(clinicImages.removedAt))).limit(1)
    : pictures;
  const attached = [...new Map([...(named.length ? pictures : []), ...(logo ? [logo] : [])].map((p) => [p.id, p])).values()];
  const src = (id: string) => (attached.some((p) => p.id === id) ? `cid:${id}` : null);
  return {
    to: mail.to.trim(),
    subject: mail.subject.replace(/[\r\n]+/gu, " ").slice(0, 200),
    text: [toPlain(mail.text), mail.footer].filter(Boolean).join("\n\n"),
    html: frame(setup.brand, toHtml(mail.text, { color: setup.color, image: src }), mail.footer ?? null, { color: setup.color, logo: logo ? `cid:${logo.id}` : null }),
    attachments: attached.map((p) => ({ filename: `${p.kind}.${p.mime.split("/")[1]}`, content: Buffer.from(p.bytes), contentType: p.mime, cid: p.id })),
  };
}

export type Delivery = "sent" | "not_configured" | "demo";

export async function deliver(setup: MailSetup, mail: Mail): Promise<Delivery> {
  const result = await sendMail(setup.config, mail);
  return result.delivered ? "sent" : result.reason;
}

export const looksLikeEmail = (value: string | null | undefined): value is string =>
  value != null && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/u.test(value.trim());
