import type {
  SubscriptionCheckoutInput,
  SubscriptionCheckoutResult,
  SubscriptionPaymentProvider,
  ProviderSubscriptionState,
} from './provider';

/**
 * SimulatorSubscriptionAdapter (Phase G.2) — the test-mode subscription
 * provider, following the existing `payments/dev/*` simulator pattern:
 *
 *   - NO external calls, ever.
 *   - Deterministic ids: `sim_sub_<our subscription id>` — stable across
 *     calls, so reconciliation/lookups behave like a real provider ref.
 *   - The provider's "state" IS our local row (transitions are driven
 *     exclusively through the DEV simulate route, which calls the SAME
 *     lifecycle entry point as the production webhook path — what tests
 *     exercise is exactly what production runs).
 *   - "Webhook signatures" are a shared secret between the dev route and
 *     this adapter: verification accepts only the deterministic
 *     simulator-signed prefix, so nothing else can drive simulator
 *     transitions through the webhook route.
 *
 * The dev simulate route (subscription/dev/simulate) is hard-gated to
 * NODE_ENV !== 'production' (404 otherwise) AND requires the shop's
 * subscription to actually be provider=simulator.
 */
export const SIMULATOR_SIGNATURE = 'simulator-signed';

export class SimulatorSubscriptionAdapter implements SubscriptionPaymentProvider {
  readonly provider = 'simulator' as const;

  isConfigured(): boolean {
    // The simulator is available exactly when it is usable: outside
    // production. In production it is never a legitimate checkout choice
    // (the route layer also hard-rejects it there).
    return process.env.NODE_ENV !== 'production';
  }

  async createCheckout(
    input: SubscriptionCheckoutInput,
  ): Promise<SubscriptionCheckoutResult> {
    return {
      providerSubscriptionId: `sim_sub_${input.subscriptionId}`,
      providerCustomerId: `sim_cust_${input.shopId}`,
      checkout: {
        kind: 'simulator',
        // The DEV-only route that fires the lifecycle transitions. It 404s
        // in production — the URL is a convenience pointer for tests/dev.
        devSimulateUrl: `/api/v1/shops/me/subscription/dev/simulate`,
      },
    };
  }

  async fetchState(providerSubscriptionId: string): Promise<ProviderSubscriptionState> {
    // The simulator has no external state: our row IS the state. The
    // reconciliation cron treats 'unknown' as "leave local state alone",
    // which is exactly right here.
    return { status: 'unknown', rawStatus: 'simulator', currentPeriodEnd: null };
  }

  verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
    // The simulator never receives real webhooks; the dev route calls the
    // lifecycle directly. Accept only the deterministic simulator marker
    // so the (dev-only) webhook plumbing can be exercised end-to-end.
    return signature === SIMULATOR_SIGNATURE && typeof rawBody === 'string' && rawBody.length > 0;
  }

  async cancelAtCycleEnd(_providerSubscriptionId: string): Promise<boolean> {
    return true; // no external mandate — local state is authoritative
  }

  async resume(_providerSubscriptionId: string): Promise<boolean> {
    return true;
  }
}
