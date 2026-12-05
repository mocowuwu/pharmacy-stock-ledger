import { getTranslations } from "next-intl/server";
import { publicBranding } from "@/lib/dal/settings";
import { APP_VERSION } from "@/lib/app-download";
import { attendanceAddress } from "@/lib/attendance/address";

const escape = (text: string) =>
  text.replace(/[&<>"']/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * The page an attendee opens from a link the owner sends them -- the only
 * page of the pharmacy's they can reach. It installs the app and says what to
 * type; it signs nobody in and shows nothing about the pharmacy beyond its
 * name.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const locale = url.searchParams.get("lang") === "en" ? "en" : "id";
  const t = await getTranslations({ locale, namespace: "attendance.install" });
  const branding = await publicBranding();
  const address = attendanceAddress(request.headers);
  const name = branding.businessName?.trim() || t("fallbackName");
  const steps = ["1", "2", "3", "4", "5"] as const;

  const html = `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(t("title"))}</title>
<style>
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: #f6f4fb; color: #221c33; }
  main { max-width: 34rem; margin: 0 auto; padding: 28px 18px 40px; }
  h1 { font-size: 1.5rem; margin: 0 0 4px; }
  .muted { color: #5d5670; font-size: .95rem; }
  .card { background: #fff; border: 1px solid #e4dff0; border-radius: 16px; padding: 18px; margin-top: 18px; }
  a.button { display: block; text-align: center; background: #6b4fd8; color: #fff; text-decoration: none;
    font-weight: 600; border-radius: 12px; padding: 14px; min-height: 44px; box-sizing: border-box; margin-top: 14px; }
  ol { padding-left: 1.3rem; margin: 0; } li { margin: 10px 0; }
  code { display: block; margin-top: 6px; padding: 10px 12px; background: #f1edfa; border-radius: 10px;
    font: 15px/1.4 ui-monospace, monospace; word-break: break-all; user-select: all; }
  .lang { text-align: right; font-size: .9rem; } .lang a { color: #6b4fd8; }
</style>
</head>
<body><main>
  <p class="lang"><a href="?lang=${locale === "id" ? "en" : "id"}">${escape(t("otherLanguage"))}</a></p>
  <h1>${escape(t("heading"))}</h1>
  <p class="muted">${escape(t("subheading", { name }))}</p>
  <div class="card">
    <strong>Confi-D</strong> <span class="muted">${escape(t("version", { version: APP_VERSION }))}</span>
    <a class="button" href="app" download>${escape(t("download"))}</a>
  </div>
  <div class="card">
    <ol>
      ${steps
        .map(
          (n) =>
            `<li>${escape(t(`steps.${n}`))}${n === "3" ? `<code>${escape(address)}</code>` : ""}</li>`,
        )
        .join("\n      ")}
    </ol>
  </div>
  <p class="muted">${escape(t("stuck"))}</p>
  <p class="muted">${escape(t("privacy"))}</p>
</main></body>
</html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
