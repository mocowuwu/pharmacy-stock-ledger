import { zipSync } from "fflate";
import { readFormFiles } from "@/lib/dal/clinic/clients";
import { AuthenticationError, PermissionError } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";

/** Everything attached to one filled-in form, in one download. */
export async function GET(_request: Request, { params }: RouteContext<"/clinic/forms/responses/[id]/files">) {
  const { id } = await params;
  if (!isUuid(id)) return new Response(null, { status: 404 });
  try {
    const files = await readFormFiles(id);
    if (files.length === 0) return new Response(null, { status: 404 });
    // Numbered, because a phone calls every photo by the same name. Pictures
    // and PDFs are already packed, so they are stored as they are.
    const zip = zipSync(Object.fromEntries(files.map((f, i) => [`${i + 1}-${f.name}`, new Uint8Array(f.bytes)])), { level: 0 });
    return new Response(new Uint8Array(zip), {
      headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="form-${id.slice(0, 8)}.zip"`, "cache-control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof PermissionError || error instanceof AuthenticationError) return new Response(null, { status: 403 });
    throw error;
  }
}
