import type {
  SubscriptionCheckoutInput,
  SubscriptionCheckoutResult,
  SubscriptionPaymentProvider,
  ProviderSubscriptionState,
} from './provider';

/**
 * PrepaidSubscriptionAdapter (Phase G.5) — the NO-MANDATE path.
 *
 * Prepaid terms exist because of two hard realities of Indian recurring
 * payments (docs/ecosystem/04-SUBSCRIPTION-ARCHITECTURE.md § prepaid
 * terms): UPI AutoPay mandates are capped at ₹15,000 (the "frictionless
 * ceiling") and AutoPay is not universally available. A prepaid term is
 * simply: pay N months upfront (any instrument — UPI intent, NEFT, cash at
 * the office), get a fixed-term subscription with NO auto-renewal. Renewal
 * is a NEW checkout.
 *
 * Activation discipline (the quality bar: no client-trusted activation):
 * checkout creates the subscription in the 'paused' pre-activation state +
 * a SubscriptionPayment('created'). The subscription only becomes 'active'
 * when an ADMIN with billing.write + step-up confirms the money arrived
 * (POST /api/v1/admin/subscriptions/:id/confirm-payment — the same
 * lifecycle entry point as the webhooks). A UPI-intent verification path
 * can later call the same transition with source 'webhook'.
 */
export class PrepaidSubscriptionAdapter implements SubscriptionPaymentProvider {
  readonly provider = 'prepaid' as const;

  isConfigured(): boolean {
    // Prepaid needs no credentials by design — it is the always-available
    // fallback when Razorpay is not configured.
    return true;
  }

  async createCheckout(_input: SubscriptionCheckoutInput): Promise<SubscriptionCheckoutResult> {
    return {
      providerSubscriptionId: null, // no mandate, no external reference
      providerCustomerId: null,
      checkout: {
        kind: 'prepaid',
        instructions:
          'Pay the quoted amount by UPI/bank transfer as instructed by the platform. ' +
          'Your subscription activates when our team confirms the payment ' +
          '(Admin → Subscriptions → Confirm payment).',
      },
    };
  }

  async fetchState(_providerSubscriptionId: string): Promise<ProviderSubscriptionState> {
    // No external state — the local row is authoritative, and the aging
    // sweep expires prepaid terms at currentPeriodEnd (renewal is a new
    // checkout, never an automatic charge).
    return { status: 'unknown', rawStatus: 'prepaid', currentPeriodEnd: null };
  }

  verifyWebhookSignature(_rawBody: string, _signature: string | null): boolean {
    // No webhook source exists for prepaid v1 — nothing verifies, so
    // nothing can be forged through the webhook route either.
    return false;
  }

  async cancelAtCycleEnd(_providerSubscriptionId: string): Promise<boolean> {
    return true; // nothing to cancel externally
  }

  async resume(_providerSubscriptionId: string): Promise<boolean> {
    return true;
  }
}
