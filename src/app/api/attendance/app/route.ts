import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { APP_VERSION, findApk } from "@/lib/app-download";

/**
 * The Confi-D app, for anyone. Attendees at other clinics are not on the
 * pharmacy's private network, and this address is the one they can reach.
 * The file grants nothing: every account still signs in, and every attendee's
 * phone still waits for the owner's approval.
 */
export async function GET() {
  const apk = await findApk();
  if (!apk.ok) return new Response(apk.reason, { status: 503, headers: { "Cache-Control": "no-store" } });
  const body = Readable.toWeb(createReadStream(apk.path)) as ReadableStream;
  return new Response(body, {
    headers: {
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Length": String(apk.size),
      "Content-Disposition": `attachment; filename="confi-d-${APP_VERSION}.apk"`,
      "Cache-Control": "no-store",
    },
  });
}
