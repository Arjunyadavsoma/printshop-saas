/** Base class for all platform errors — carries a stable `code` for clients. */
export class AppError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode: number = 500,
    public readonly context?: Record<string, unknown>,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

/** The caller supplied data that failed Zod / domain validation. */
export class ValidationError extends AppError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, 'VALIDATION_ERROR', 400, context);
  }
}

/** A resource wasn't found. */
export class NotFoundError extends AppError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, 'NOT_FOUND', 404, context);
  }
}

/** The caller is authenticated but lacks the role / tenant scope. */
export class ForbiddenError extends AppError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, 'FORBIDDEN', 403, context);
  }
}

/** No authenticated principal, or token expired. */
export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, 'UNAUTHORIZED', 401);
  }
}

/**
 * An entitlement gate denied a PAID feature to a shop (Phase H).
 *
 * Same 403 semantics as ForbiddenError, but the machine-readable
 * ENTITLEMENT_REQUIRED code (already emitted by the register/pair device
 * gates) lets clients distinguish "your plan does not include this feature
 * — here is the upgrade route" from a genuine authorization failure and
 * render an actionable upsell card instead of a bare error. `context`
 * carries the upsell payload ({ feature, planKey, effectiveTier,
 * upgradeHint, renewalRoute }) and serializes as `error.details` in the
 * API envelope.
 */
export class EntitlementRequiredError extends AppError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, 'ENTITLEMENT_REQUIRED', 403, context);
  }
}

/**
 * A numeric plan quota was exceeded — creating ONE MORE of the gated
 * resource (device / printer / staff account) would go past the plan's
 * limit (Phase H quota surface).
 *
 * 402 Payment Required (the denial is commercial, not an authz failure)
 * plus a structured payload in `context` — { quota, limit, current,
 * planKey, effectiveTier, upgradeHint, renewalRoute } — so every client
 * (web, PrintEXE, Android) can render the renewal/upsell route. The
 * payload rides the envelope as `error.details` (src/lib/api/envelope.ts
 * `fail()` serializes AppError.context verbatim — the payload channel
 * already existed; no envelope change was needed).
 */
export class QuotaExceededError extends AppError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, 'QUOTA_EXCEEDED', 402, context);
  }
}

/** A rate-limit was hit. */
export class RateLimitError extends AppError {
  constructor(message = 'Too many requests') {
    super(message, 'RATE_LIMITED', 429);
  }
}

/** An external adapter call failed. */
export class AdapterError extends AppError {
  constructor(provider: string, message: string, context?: Record<string, unknown>) {
    super(`[${provider}] ${message}`, 'ADAPTER_ERROR', 502, { provider, ...context });
  }
}
