import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/**
 * The private-network ranges, for `allowedDevOrigins` below.
 *
 * Written as ranges rather than as one machine's address because the address
 * is handed out by the router and changes; pinning today's IP would work until
 * the next power cut.
 */
const PRIVATE_LAN = [
  "192.168.*.*",
  "10.*.*.*",
  ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`),
  // Bonjour names, which is how a Mac is reachable without knowing its IP.
  "*.local",
];

/**
 * How much one upload may hold. Two limits, and they must agree: a server
 * action refuses more than its own, and because `src/proxy.ts` exists Next also
 * keeps only this much of a request for it to read -- 10 MB unless told, cutting
 * the rest off without refusing it, which crashes the page. An Orchid backup of
 * six years is just over 10 MB.
 */
const UPLOAD_LIMIT = "64mb";

const nextConfig: NextConfig = {
  /**
   * Development only, and it has no effect on a production build.
   *
   * `next dev` refuses to serve its own JavaScript chunks to a page loaded from
   * an origin it was not started on -- it answers 403. Opening the till from a
   * phone on the LAN does exactly that: the address is the machine's IP, not
   * localhost. The page still renders, because the HTML comes from the server,
   * so the failure looks like nothing rather than an error -- every button is
   * present and dead, because React never hydrates.
   *
   * Testing on a phone is the point of the barcode camera, so the LAN has to
   * work.
   */
  allowedDevOrigins: PRIVATE_LAN,

  experimental: {
    serverActions: {
      // The default is 1 MB. A year of sales history is several megabytes of
      // CSV, an Orchid backup more, and an import sends it again for the preview
      // and the commit. The actions still check the session before they read a row.
      bodySizeLimit: UPLOAD_LIMIT,
    },
    proxyClientMaxBodySize: UPLOAD_LIMIT,
  },

  // The database driver and argon2 bindings must stay on the server rather than
  // being traced into any client bundle.
  serverExternalPackages: ["pg", "@electric-sql/pglite", "@node-rs/argon2"],
};

export default withNextIntl(nextConfig);
