/**
 * SubscriptionPaymentProvider seam (Phase G.2).
 *
 * ── What this module is ─────────────────────────────────────────────────
 * The provider abstraction behind subscription billing — the analogue of
 * the one-shot `PaymentAdapter` seam (`packages/adapters/src/payment/` +
 * `PaymentAdapterRegistry`), specialised for RECURRING billing:
 *
 *   createCheckout(...)          → open a provider checkout for a
 *                                  ShopSubscription (Razorpay: create/cache
 *                                  an immutable Plan, then create the
 *                                  Subscription; simulator: deterministic
 *                                  ids, no network).
 *   fetchState(providerSubId)    → the provider's view of the subscription
 *                                  (reconciliation drift halt).
 *   verifyWebhookSignature(...)  → HMAC verification of the raw webhook
 *                                  body, FAIL-CLOSED.
 *   cancelAtCycleEnd(...)        → best-effort provider-side cancel
 *                                  (renewals must stop when the shopkeeper
 *                                  sets cancelAtPeriodEnd).
 *
 * ── Credentials model (differs from one-shot payments ON PURPOSE) ───────
 * One-shot payments route to the SHOPKEEPER'S own PSP account
 * (`shop.paymentCredentials` — money flows to the shop). Subscriptions are
 * PLATFORM billing: the platform charges the shop for the SaaS itself, so
 * the adapters read PLATFORM-level env credentials:
 *
 *   RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET — API credentials. When absent
 *   the Razorpay adapter reports UNAVAILABLE (503) and checkout cleanly
 *   offers the prepaid/manual path instead (the task's no-mandate
 *   fallback for the ₹15,000 UPI-AutoPay frictionless ceiling).
 *   RAZORPAY_WEBHOOK_SECRET — the dashboard webhook secret. Razorpay signs
 *   webhook bodies with the WEBHOOK secret (not the key secret); when
 *   absent, signature verification fails CLOSED (verification returns
 *   false — an unverifiable event is never applied).
 *
 * ── The simulator provider ──────────────────────────────────────────────
 * `simulator` is the test-mode provider (pattern: the existing
 * `payments/dev/*` simulators): deterministic ids, no external calls,
 * transitions driven exclusively through the DEV simulate route which
 * calls the SAME lifecycle entry point as the production webhook path —
 * so what tests exercise is exactly what production runs.
 */

import { RazorpaySubscriptionAdapter } from './razorpay-subscription.adapter';
import { SimulatorSubscriptionAdapter } from './simulator-subscription.adapter';
import { PrepaidSubscriptionAdapter } from './prepaid-subscription.adapter';

// ── Provider identity + wire shapes ──────────────────────────────────────

/** Subscription billing providers (ShopSubscription.provider value set). */
export type SubscriptionProvider = 'razorpay' | 'prepaid' | 'manual' | 'simulator';

/** The provider's view of a subscription, mapped to OUR status vocabulary.
 *  'unknown' = the provider cannot answer (API error) — reconciliation
 *  leaves local state untouched rather than guessing. */
export type ProviderSubscriptionStatus =
  | 'paused' // created / authenticated / never charged (pre-activation)
  | 'active'
  | 'past_due' // halted / pending retries
  | 'canceled'
  | 'expired' // completed
  | 'unknown';

export interface ProviderSubscriptionState {
  status: ProviderSubscriptionStatus;
  /** Raw provider status string (audit trail). */
  rawStatus: string | null;
  /** Current period end per the provider, when it reports one. */
  currentPeriodEnd: Date | null;
}

/** Input to createCheckout — the ShopSubscription row (already persisted in
 *  the 'paused' pre-activation state) plus everything the provider needs. */
export interface SubscriptionCheckoutInput {
  /** OUR ShopSubscription id (carried in provider notes so webhooks can
   *  resolve the subscription WITHOUT trusting payload fields). */
  subscriptionId: string;
  shopId: string;
  planKey: string;
  /** The published PlanVersion (grandfathering pin) — part of the Razorpay
   *  plan-cache composite key. */
  planVersionId: string;
  billingPeriod: string;
  /** The price of record from the Phase-F snapshot — INTEGER PAISE. */
  amountPaise: number;
  currency: string;
  /** Period duration in ms (currentPeriodEnd - currentPeriodStart). */
  periodMs: number;
}

/** Razorpay Checkout opens client-side with (keyId, subscriptionId); the
 *  simulator returns a dev URL; prepaid returns manual instructions. */
export interface SubscriptionCheckoutResult {
  /** External subscription reference to persist (null for prepaid/manual). */
  providerSubscriptionId: string | null;
  /** ProviderCustomerId when the provider mints one (Razorpay). */
  providerCustomerId: string | null;
  /** Provider-specific checkout payload for the client. */
  checkout:
    | { kind: 'razorpay'; keyId: string; subscriptionId: string }
    | { kind: 'simulator'; devSimulateUrl: string }
    | { kind: 'prepaid'; instructions: string };
}

/** Thrown by adapters when platform credentials are absent — the checkout
 *  route maps this to 503 PROVIDER_UNAVAILABLE and offers prepaid/manual. */
export class SubscriptionProviderUnavailableError extends Error {
  constructor(
    message: string,
    readonly provider: SubscriptionProvider,
  ) {
    super(message);
    this.name = 'SubscriptionProviderUnavailableError';
  }
}

// ── The seam ─────────────────────────────────────────────────────────────

export interface SubscriptionPaymentProvider {
  /** Provider key (ShopSubscription.provider value). */
  readonly provider: SubscriptionProvider;

  /** Are platform credentials present? (Razorpay: KEY_ID + KEY_SECRET.)
   *  When false the checkout route must NOT call createCheckout — it
   *  returns 503 and the client falls back to prepaid/manual. */
  isConfigured(): boolean;

  /** Open a checkout for a freshly-created (paused) subscription. */
  createCheckout(input: SubscriptionCheckoutInput): Promise<SubscriptionCheckoutResult>;

  /** Fetch the provider's current state (reconciliation). Never throws for
   *  "cannot answer" — returns status 'unknown' instead. */
  fetchState(providerSubscriptionId: string): Promise<ProviderSubscriptionState>;

  /** Verify a webhook signature over the RAW body — FAIL-CLOSED: any
   *  missing configuration or malformed signature returns false. */
  verifyWebhookSignature(rawBody: string, signature: string | null): boolean;

  /** Best-effort provider-side cancel at cycle end (local state stays
   *  authoritative; reconciliation catches drift). Returns false when the
   *  provider call fails — the caller audits and continues. */
  cancelAtCycleEnd(providerSubscriptionId: string): Promise<boolean>;

  /** Best-effort provider-side resume after a cancel_at_cycle_end request
   *  (Razorpay can resume a subscription cancelled within the window). */
  resume(providerSubscriptionId: string): Promise<boolean>;
}

// ── Registry ─────────────────────────────────────────────────────────────

/**
 * Routes to the correct SubscriptionPaymentProvider concrete — the same
 * registration pattern as the one-shot `PaymentAdapterRegistry`
 * (src/lib/payments/registry.ts), kept module-local because the
 * subscription adapters are stateless env-driven concretes with no
 * container dependencies (adding them to the Container interface would
 * force test-container plumbing for zero benefit — the registry is
 * swappable via `register` exactly like its one-shot sibling).
 */
export class SubscriptionPaymentProviderRegistry {
  private providers = new Map<SubscriptionProvider, SubscriptionPaymentProvider>();

  register(provider: SubscriptionPaymentProvider): this {
    this.providers.set(provider.provider, provider);
    return this;
  }

  get(provider: SubscriptionProvider): SubscriptionPaymentProvider {
    const p = this.providers.get(provider);
    if (!p) {
      throw new SubscriptionProviderUnavailableError(
        `No subscription payment provider registered for '${provider}'`,
        provider,
      );
    }
    return p;
  }

  available(): SubscriptionProvider[] {
    return [...this.providers.values()].filter((p) => p.isConfigured()).map((p) => p.provider);
  }
}

/** The process-wide registry (mirrors the one-shot registry's eager
 *  construction in the container). */
export const subscriptionPaymentProviders = new SubscriptionPaymentProviderRegistry()
  .register(new RazorpaySubscriptionAdapter())
  .register(new SimulatorSubscriptionAdapter())
  .register(new PrepaidSubscriptionAdapter());
