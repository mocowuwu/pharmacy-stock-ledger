import { publicImage } from "@/lib/dal/clinic/site";
import { isUuid } from "@/lib/format/ids";

/** The clinic's own pictures: its logo, its gallery, its gift card designs. Nothing about a client is in this table. */
export async function GET(_request: Request, { params }: RouteContext<"/book/image/[id]">) {
  const { id } = await params;
  const image = isUuid(id) ? await publicImage(id) : null;
  if (!image) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(image.bytes), {
    headers: { "content-type": image.mime, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" },
  });
}
