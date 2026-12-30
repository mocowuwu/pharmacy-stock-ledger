import localFont from "next/font/local";

/** The clinic's own face, on its staff screens and on the pages its clients see. */
export const clinicFont = localFont({
  src: [
    { path: "./DMSans-Regular.woff2", weight: "400" },
    { path: "./DMSans-Medium.woff2", weight: "500" },
    { path: "./DMSans-Bold.woff2", weight: "700" },
  ],
  variable: "--font-clinic",
});
