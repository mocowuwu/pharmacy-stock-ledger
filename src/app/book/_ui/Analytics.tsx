import Script from "next/script";

/**
 * Google Analytics, only where the owner typed their own id, and only on the
 * booking page and the website. A client's visit, form or account never tells
 * Google it was opened.
 */
export function Analytics({ id }: { id: string | null }) {
  if (!id) return null;
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="afterInteractive" />
      <Script id="clinic-analytics" strategy="afterInteractive">{`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${id}');`}</Script>
    </>
  );
}
