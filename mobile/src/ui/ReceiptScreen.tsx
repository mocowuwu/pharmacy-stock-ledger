import { translator } from "../i18n";
import type { MessageKey } from "../i18n";
import { native } from "../native";
import { readHistory, readQueue, readSnapshot } from "../lib/store";
import type { Receipt } from "../storage-format";
import { Alert, Bar, Empty } from "./components";
import { Icon } from "./icons";
import { useApp } from "./context";
import { formatExpiry, formatMoney, formatMoment, formatRate } from "./format";

/**
 * The customer's receipt.
 *
 * In the pharmacy's receipt language, not the cashier's: it is the customer's
 * document. A sale rung online carries the server's own number. An offline
 * sale says plainly that its number is temporary -- the real one comes when
 * the phone syncs, and the server keeps this one on the sale so a paper
 * receipt can always be matched to it.
 */
export function ReceiptScreen({ clientId }: { clientId: string }) {
  const { t, go, session, revision } = useApp();
  void revision;

  const queued = readQueue().sales.find((e) => e.sale.clientId === clientId);
  const synced = readHistory().sales.find((e) => e.clientId === clientId);
  const receipt: Receipt | undefined = queued?.receipt ?? synced?.receipt;
  const snapshot = readSnapshot();

  const back = () => go(session ? "/till" : "/queue", { replace: true });

  if (!receipt || !snapshot) {
    return (
      <div className="screen">
        <Bar title={t("receipt.title")} onBack={back} />
        <main>
          <div className="card">
            <Empty icon="receipt">{t("receipt.notFound")}</Empty>
          </div>
        </main>
      </div>
    );
  }

  const s = snapshot.data.settings;
  const offline = receipt.offlineNumber != null;
  const number = receipt.saleNumber ?? receipt.offlineNumber ?? "";
  const r = translator(s.receiptLocale);
  const loc = s.receiptLocale;

  return (
    <div className="screen">
      <Bar title={number} sub={t("receipt.title")} onBack={back} />
      <main className="with-dock">
        <div className="no-print">
          {queued && session ? (
            <div className="hero" style={{ paddingTop: 8 }}>
              <div className="hero-icon ok">
                <Icon name="check" size={36} strokeWidth={2.5} />
              </div>
              <h2>{t("receipt.saved")}</h2>
              <p>{t("receipt.queued")}</p>
            </div>
          ) : queued ? (
            <Alert tone="notice">{t("receipt.queued")}</Alert>
          ) : !offline && session ? (
            <div className="hero" style={{ paddingTop: 8 }}>
              <div className="hero-icon ok">
                <Icon name="check" size={36} strokeWidth={2.5} />
              </div>
              <h2>{t("receipt.done")}</h2>
              <p>{t("receipt.doneBody", { number })}</p>
            </div>
          ) : null}
          {synced && offline ? (
            <Alert tone={synced.status === "review" ? "warning" : "ok"}>
              <strong>{synced.saleNumber ? t("receipt.synced", { number: synced.saleNumber }) : t("queue.status.review")}</strong>
              {synced.status === "review" ? t("receipt.reviewHelp") : t(`queue.status.${synced.status}` as MessageKey)}
            </Alert>
          ) : null}
        </div>

        <div className="card receipt">
          <div className="head">
            {/* The same fallback the website's receipt uses (its app.name). */}
            <strong>{s.businessName || r("receipt.fallbackName")}</strong>
            {s.businessAddress ? <div>{s.businessAddress}</div> : null}
            {s.businessPhone ? (
              <div>
                {r("receipt.phone")} {s.businessPhone}
              </div>
            ) : null}
            {s.npwp ? (
              <div>
                {r("receipt.npwp")} {s.npwp}
              </div>
            ) : null}
            {s.licenceNumber ? (
              <div>
                {r("receipt.licence")} {s.licenceNumber}
              </div>
            ) : null}
          </div>
          {offline ? <div className="offline-note">{r("receipt.offline")}</div> : null}
          <div className="line">
            <span>{r("receipt.number")}</span>
            <span>{number}</span>
          </div>
          <div className="line">
            <span>{r("receipt.date")}</span>
            <span>{formatMoment(receipt.soldAt, loc, s.timezone)}</span>
          </div>
          <div className="line">
            <span>{r("receipt.cashier")}</span>
            <span>{receipt.cashierName}</span>
          </div>
          <hr />
          {receipt.lines.map((line) => (
            <div key={line.itemId} style={{ marginBottom: 6 }}>
              <div>{line.name}</div>
              <div className="line">
                <span>
                  {line.qty} {line.unit} × {formatMoney(line.unitPrice)}
                </span>
                <span>{formatMoney(line.amount)}</span>
              </div>
              {line.lots.filter((lot) => lot.expiryDate).map((lot) => (
                <div className="lot" key={lot.batchId}>
                  {r("receipt.lot")} {lot.lotNumber ?? "—"} · {r("receipt.expiry")} {formatExpiry(lot.expiryDate, loc)}
                </div>
              ))}
            </div>
          ))}
          <hr />
          <div className="line">
            <span>{r("receipt.subtotal")}</span>
            <span>{formatMoney(receipt.subtotal)}</span>
          </div>
          {receipt.discount > 0 ? (
            <div className="line">
              <span>{r("receipt.discount")}</span>
              <span>−{formatMoney(receipt.discount)}</span>
            </div>
          ) : null}
          {receipt.taxAmount > 0 && receipt.taxRateBps != null ? (
            <div className="line">
              <span>
                {receipt.taxMode === "inclusive"
                  ? r("receipt.taxIncluded", { rate: formatRate(receipt.taxRateBps) })
                  : r("receipt.tax", { rate: formatRate(receipt.taxRateBps) })}
              </span>
              <span>{formatMoney(receipt.taxAmount)}</span>
            </div>
          ) : null}
          <div className="line grand">
            <span>{r("receipt.total")}</span>
            <span>{formatMoney(receipt.total)}</span>
          </div>
          <div className="line">
            <span>{r("receipt.payment")}</span>
            <span>{r(`payment.${receipt.paymentMethod}` as MessageKey)}</span>
          </div>
          {receipt.tendered != null ? (
            <>
              <div className="line">
                <span>{r("receipt.tendered")}</span>
                <span>{formatMoney(receipt.tendered)}</span>
              </div>
              <div className="line">
                <span>{r("receipt.change")}</span>
                <span>{formatMoney(receipt.change ?? 0)}</span>
              </div>
            </>
          ) : null}
          <hr />
          {offline ? <p style={{ textAlign: "center", margin: 0 }}>{r("receipt.offlineHelp")}</p> : null}
          {s.receiptFooter ? (
            <p style={{ textAlign: "center", margin: offline ? "6px 0 0" : 0 }}>{s.receiptFooter}</p>
          ) : null}
        </div>

      </main>
      <div className="dock no-print">
        <div className="inner">
          <button className="big" onClick={() => native().print(number)} style={{ minWidth: 0, flex: session ? "0 0 auto" : 1 }}>
            <Icon name="printer" /> {t("receipt.print")}
          </button>
          {session ? (
            <button className="primary big" style={{ flex: 1 }} onClick={() => go("/till", { replace: true })}>
              <Icon name="plus" /> {t("receipt.newSale")}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
