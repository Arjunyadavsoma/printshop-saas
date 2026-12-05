/**
 * Lazy Razorpay Checkout.js loader (Phase I.2).
 *
 * The subscription checkout response carries exactly what the Razorpay
 * checkout script needs ({ kind: 'razorpay', keyId, subscriptionId } —
 * Phase G's SubscriptionCheckoutResult). This module loads the STANDARD
 * script (https://checkout.razorpay.com/v1/checkout.js) ON DEMAND — never
 * at page load — and only when a Razorpay checkout actually starts, per
 * the Phase-I quality bar ("Razorpay script loaded lazily only when
 * needed").
 *
 * There is no prior checkout.razorpay.com usage in the repo to mirror (the
 * one-shot order checkout is UPI-intent based — it returns checkoutUrl/
 * upiUri/qrPayload and the customer pays in their UPI app), so this is the
 * canonical first Checkout.js integration: the documented window.Razorpay
 * flow (script → new window.Razorpay(options) → .open()), with the
 * subscription mandate variant (subscription_id instead of order_id).
 */

/** The minimal surface of window.Razorpay we consume. */
export interface RazorpayCheckoutInstance {
  open: () => void;
  on?: (event: string, handler: (payload: unknown) => void) => void;
}

export interface RazorpayConstructor {
  new (options: Record<string, unknown>): RazorpayCheckoutInstance;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

/** Module-level cache: the script is injected at most once per page. */
let loaderPromise: Promise<void> | null = null;

export const RAZORPAY_CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

/**
 * Ensure checkout.js is loaded. Resolves when window.Razorpay is available;
 * rejects with an honest, user-facing message when the script cannot load
 * (offline, blocked). Safe to call repeatedly — concurrent callers share
 * the one in-flight promise, and after success it resolves immediately.
 */
export function loadRazorpayCheckout(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout can only be opened in the browser.'));
  }
  if (window.Razorpay) return Promise.resolve();
  if (loaderPromise) return loaderPromise;

  loaderPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = RAZORPAY_CHECKOUT_SRC;
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) resolve();
      else {
        // Loaded but the global is missing — treat as a failed load so the
        // caller can fall back honestly instead of calling undefined.
        loaderPromise = null;
        reject(new Error('Razorpay Checkout loaded but was unavailable. Try again or use the prepaid option.'));
      }
    };
    script.onerror = () => {
      // Reset so a later retry (e.g. back online) can attempt again.
      loaderPromise = null;
      script.remove();
      reject(
        new Error(
          'Could not load Razorpay Checkout — check your internet connection and try again, or choose the prepaid option.',
        ),
      );
    };
    document.body.appendChild(script);
  });
  return loaderPromise;
}
