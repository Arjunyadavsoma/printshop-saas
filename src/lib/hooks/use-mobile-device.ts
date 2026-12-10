'use client';

import { useEffect, useState } from 'react';

/**
 * Detect whether the current device can plausibly launch a `upi://` intent.
 *
 * Why this exists: on phones (Android / iPhone / iPad), navigating to a
 * `upi://pay?…` URI hands off to the OS UPI intent picker — that's the
 * intended "Open UPI app" flow. On desktop browsers NO app registers the
 * `upi://` scheme, so `window.location.href = 'upi://…'` lands on Chrome's
 * `net::ERR_UNKNOWN_URL_SCHEME` error page, which looks like the site is
 * broken. The fix is to only attempt the navigation on devices that can
 * handle it and point everyone else at the scannable UPI QR code.
 *
 * Returns:
 *   - `null` before mount (SSR + first client render) — callers should
 *     render the mobile-affordant UI and let the effect correct it, so
 *     there is never a server/client hydration mismatch.
 *   - `true`  on touch-phone/tablet user agents.
 *   - `false` on desktop user agents.
 *
 * UA sniffing is imperfect (iPadOS 13+ masquerades as Mac Safari by
 * default), so `false` never BLOCKS payment — callers treat `false` as
 * "prefer the QR", and the QR works everywhere. `true` only gates the
 * automatic deep-link navigation.
 */
export function useMobileDevice(): boolean | null {
  const [isMobile, setIsMobile] = useState<boolean | null>(null);

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const ua = navigator.userAgent;
    // iPadOS 13+ reports as Macintosh but is the only "Mac" with touch
    // support — include it so iPads still get the app-launch button.
    const isIpadSafari =
      /Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
    const mobile =
      /Android|webOS|BlackBerry|Opera Mini|IEMobile/i.test(ua) ||
      /iPhone|iPod/i.test(ua) ||
      isIpadSafari;
    setIsMobile(mobile);
  }, []);

  return isMobile;
}
