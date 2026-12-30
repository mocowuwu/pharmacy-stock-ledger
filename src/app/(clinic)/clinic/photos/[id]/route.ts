import { readPhoto } from "@/lib/dal/clinic/clients";
import { AuthenticationError, PermissionError } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";

/** A client's photo. As exposed as any page, so it asks for `clinic.records` itself. */
export async function GET(_request: Request, { params }: RouteContext<"/clinic/photos/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) return new Response(null, { status: 404 });
  try {
    const photo = await readPhoto(id);
    if (!photo) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(photo.bytes), {
      headers: {
        "content-type": photo.mime,
        // Kept out of every cache: the next person at this PC may not see it.
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'",
      },
    });
  } catch (error) {
    if (error instanceof PermissionError || error instanceof AuthenticationError) return new Response(null, { status: 403 });
    throw error;
  }
}
