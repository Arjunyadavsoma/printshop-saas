'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { QrCode, Smartphone } from 'lucide-react';

/**
 * Clear design system — scannable UPI QR card.
 *
 * Renders a REAL QR code (generated client-side from the `upi://pay?…`
 * intent URI) that any UPI app can scan. This is the universal payment
 * surface that works on EVERY device:
 *
 *   - Mobile customers can tap "Open UPI app" (the OS intent picker), but
 *     the QR is the fallback when no UPI app is registered for the
 *     `upi://` scheme.
 *   - Desktop customers CANNOT open `upi://` deep links at all — the
 *     browser shows `net::ERR_UNKNOWN_URL_SCHEME`. For them the QR is the
 *     PRIMARY path: they scan it with their phone and pay the exact
 *     pre-filled amount.
 *
 * Rendering contract (NPCI BHIM QR guidance):
 *   - White background with a quiet zone (margin ≥ 2 modules) so phone
 *     cameras lock on even inside dark UI chrome.
 *   - Dark near-black modules on white — never inverted.
 *   - Generated at 512px and displayed at ~200px so it stays crisp on
 *     high-DPI screens and when zoomed.
 *
 * The QR encodes the full NPCI deep link (`pa`, `pn`, `am`, `cu`, `tn`),
 * so the customer's UPI app opens with the shop's VPA, the exact amount,
 * and the order reference pre-filled — no manual entry, no typos.
 *
 * Generation happens in a `useEffect` (client-only; `qrcode` touches
 * canvas/DOM APIs). While it renders we show a quiet skeleton; if it
 * fails we show the raw URI so the customer is never stranded.
 */

export interface UpiQrCardProps {
  /** The full `upi://pay?…` URI to encode. */
  payload: string;
  /** Human label for the amount, e.g. "₹48.00". */
  amountLabel?: string;
  /** Shop / payee display name shown under the QR. */
  payeeName?: string;
  /** Compact variant for tight surfaces (sheets, side rails). */
  compact?: boolean;
  /** Flash a highlight ring (used when we point desktop users at the QR). */
  highlighted?: boolean;
}

export function UpiQrCard({
  payload,
  amountLabel,
  payeeName,
  compact = false,
  highlighted = false,
}: UpiQrCardProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setDataUrl(null);
    setFailed(false);
    if (!payload) {
      setFailed(true);
      return;
    }
    QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 512,
      color: { dark: '#1C1C1EFF', light: '#FFFFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [payload]);

  const qrSize = compact ? 'size-40' : 'size-48 sm:size-52';

  return (
    <div
      className={[
        'flex flex-col items-center rounded-[14px] border bg-[var(--surface)] p-4 transition-shadow',
        highlighted
          ? 'border-[var(--accent)] shadow-[0_0_0_4px_var(--accent-tint)]'
          : 'border-[var(--hairline)]',
      ].join(' ')}
    >
      {/* The QR itself — always on pure white with a quiet zone. */}
      <div
        className={`${qrSize} rounded-[10px] bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.08)]`}
        role="img"
        aria-label={
          payeeName
            ? `UPI QR code — scan with any UPI app to pay${amountLabel ? ` ${amountLabel}` : ''} to ${payeeName}`
            : 'UPI QR code — scan with any UPI app to pay'
        }
      >
        {dataUrl ? (
          <img
            src={dataUrl}
            alt="UPI payment QR code"
            className="size-full object-contain"
            width={compact ? 160 : 192}
            height={compact ? 160 : 192}
          />
        ) : failed ? (
          <div className="flex size-full flex-col items-center justify-center gap-1.5 px-2 text-center">
            <QrCode className="size-6 text-[var(--label-3)]" aria-hidden="true" />
            <p className="break-all text-[10px] leading-tight text-[var(--label-3)]">{payload}</p>
          </div>
        ) : (
          <div
            className="size-full animate-pulse rounded-[6px] bg-[var(--fill)]"
            aria-hidden="true"
          />
        )}
      </div>

      {/* Caption — what to do with the QR. */}
      <div className="mt-3 flex flex-col items-center gap-0.5 text-center">
        {amountLabel && (
          <p className="text-[15px] font-bold text-[var(--accent)]">{amountLabel}</p>
        )}
        <p className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--label-2)]">
          <Smartphone className="size-3.5" aria-hidden="true" />
          Scan with any UPI app
          {payeeName ? ` · ${payeeName}` : ''}
        </p>
      </div>
    </div>
  );
}

export { UpiQrCard as ClearUpiQrCard };
export default UpiQrCard;
