import { readFormFile } from "@/lib/dal/clinic/clients";
import { AuthenticationError, PermissionError } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";

/** Something a client attached to a form. It asks for `clinic.records` itself, like any page. */
export async function GET(_request: Request, { params }: RouteContext<"/clinic/forms/files/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) return new Response(null, { status: 404 });
  try {
    const file = await readFormFile(id);
    if (!file) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "content-type": file.mime,
        "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
      },
    });
  } catch (error) {
    if (error instanceof PermissionError || error instanceof AuthenticationError) return new Response(null, { status: 403 });
    throw error;
  }
}
