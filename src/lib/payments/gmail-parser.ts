/**
 * Gmail bank-alert parser (blueprint Phase 13 [SPEC] — the ingestion gap).
 *
 * Parses Indian bank / UPI payment-provider credit notification emails into
 * structured payment evidence: amount (paise), UTR (12-digit reference),
 * receiving VPA (the merchant's UPI id the money landed on), and the message
 * timestamp. PURE — no I/O, no network, no DB; unit-tested in
 * gmail-parser.test.ts.
 *
 * SECURITY MODEL (docs/PRINTELYX-PAYMENT-RECONCILIATION-SECURITY.md):
 *   - Nothing here is trusted by itself. The parser produces a *candidate*;
 *     the matching engine (gmail-reconciliation.ts) decides auto-confirm
 *     ONLY on the full rule set (allowlisted sender + exact amount + unique
 *     UTR + receiving VPA == shop's VPA + exactly one matching order).
 *   - Anything ambiguous routes to manual review (processingStatus='pending')
 *     — the shopkeeper confirms with their eyes on the evidence, exactly
 *     like manual UTR confirmation today.
 *   - No full email bodies are persisted — only the structured fields and
 *     the Gmail message id (see PaymentEvidence.redactedMetadata).
 */

/** A parsed credit-notification candidate. Every field except receivedAt is
 *  optional-by-parse: a missing field fails the corresponding match rule
 *  instead of being guessed. */
export interface ParsedPaymentAlert {
  /** Gmail message id (dedup key — PaymentEvidence (sourceType,externalId)). */
  messageId: string;
  /** Sender email address (From header, lowercased). */
  sender: string;
  /** Received date (Gmail internalDate in ms). */
  receivedAt: Date;
  /** UTR / UPI reference number (12 digits). Null when not found. */
  utr: string | null;
  /** Amount in PAISE (integer). Null when not found. */
  amountPaise: number | null;
  /** The receiving UPI id (VPA) the credit landed on. Null when not found. */
  receivingVpa: string | null;
  /** True when the body reads as an INCOMING credit (vs debit/failed). */
  isCredit: boolean;
}

/** Extract the email address from a From header value like
 *  `"HDFC Bank" <alerts@hdfcbank.com>` or `alerts@hdfcbank.com`. */
export function parseSender(fromHeader: string): string {
  const angle = /<([^>]+)>/.exec(fromHeader);
  const raw = angle ? angle[1] : fromHeader;
  return raw.trim().toLowerCase();
}

/** Parse "Rs. 123.50" / "Rs 1,234" / "INR 99" / "₹1,234.50" into PAISE.
 *  Handles Indian digit-group commas. Returns null when no amount found.
 *  Float cents are parsed with cent-truncation (bank alerts always carry
 *  exactly 2 decimals; a third+ decimal is a parse anomaly, not rounding
 *  material — amounts are integer paise end-to-end). */
export function parseAmountPaise(text: string): number | null {
  const m =
    /(?:rs\.?|inr|₹)\s*(\d{1,7}(?:,\d{2,3})*(?:\.\d{1,2})?)/i.exec(text) ??
    /(?:amount|amt)\s*(?:of|:)?\s*(?:rs\.?|inr|₹)?\s*(\d{1,7}(?:,\d{2,3})*(?:\.\d{1,2})?)/i.exec(text);
  if (!m) return null;
  const numeric = m[1].replace(/,/g, '');
  const value = Number(numeric);
  if (!Number.isFinite(value) || value <= 0) return null;
  // Integer paise — never float arithmetic on money.
  return Math.round(value * 100);
}

/** Parse a UTR / UPI reference: a 12-digit number, usually labelled
 *  ("UPI Ref No 412345678901", "UTR/123456789012", "RRN : 123456789012").
 *  Bare 12-digit numbers are common too — we only accept one that appears
 *  near a ref label OR is the sole 12-digit run in the text (ambiguity
 *  fails to null → manual review, never a guess). */
export function parseUtr(text: string): string | null {
  // Prefer explicitly labelled refs first.
  const labelled = /(?:upi\s*(?:ref(?:erence)?|no|rrn)?|utr|rrn|transaction\s*(?:ref(?:erence)?|id)|ref(?:erence)?\s*(?:no|id)?)\s*[:\-]?\s*#?\s*(\d{12})\b/i.exec(text);
  if (labelled) return labelled[1];
  // Fall back to the sole 12-digit run. If two+ distinct 12-digit runs
  // exist we cannot know which is the UTR — return null (manual review).
  const all = text.match(/\b\d{12}\b/g) ?? [];
  const unique = [...new Set(all)];
  if (unique.length === 1) return unique[0];
  return null;
}

/** Parse the receiving UPI id (VPA) — the merchant address the credit was
 *  made to. Patterns seen across bank alerts:
 *    "credited to your a/c ... via xyz@ybl"
 *    "Payee VPA: shop@paytm"
 *    "to abc123@okicici"
 *  A VPA is `local@domain` — validate the shape; never guess. */
export function parseReceivingVpa(text: string): string | null {
  const m =
    /(?:payee\s*vpa|to\s*vpa|vpa|credited\s*to[^.\n]*?via)\s*[:\-]?\s*([a-z0-9._-]{2,64}@[a-z]{2,24})\b/i.exec(text) ??
    /\b([a-z0-9._-]{2,64}@(?:ybl|ok[a-z]+|paytm|apl|ibl|axl|upi))\b/i.exec(text);
  if (!m) return null;
  return m[1].toLowerCase();
}

/** Heuristic credit-vs-debit classification. Bank alerts for UPI credits
 *  reliably carry credit phrasing ("credited", "received", "deposited",
 *  "money added"). Debits/failed transactions say "debited"/"failed" —
 *  treat those as not-credit (they must never auto-confirm anything). */
export function looksLikeCredit(text: string): boolean {
  const credit = /\b(credit(?:ed)?|received|deposited|money\s*added)\b/i.test(text);
  const debit = /\b(debit(?:ed)?|withdrawn|sent|failed|declined)\b/i.test(text);
  return credit && !debit;
}

/** Parse a full Gmail message (headers + decoded body text) into a
 *  candidate. Never throws — unparseable fields come back null and the
 *  matching engine routes them to manual review. */
export function parsePaymentAlert(input: {
  messageId: string;
  from: string;
  internalDate: number | string | Date;
  bodyText: string;
}): ParsedPaymentAlert {
  return {
    messageId: input.messageId,
    sender: parseSender(input.from),
    receivedAt: new Date(input.internalDate),
    utr: parseUtr(input.bodyText),
    amountPaise: parseAmountPaise(input.bodyText),
    receivingVpa: parseReceivingVpa(input.bodyText),
    isCredit: looksLikeCredit(input.bodyText),
  };
}

/**
 * Sender allowlist — the mails whose credit claims are ELIGIBLE for
 * auto-confirm at all. Configured via GMAIL_ALLOWED_SENDERS (comma-separated
 * email addresses). Default: the common transactional UPI/bank alert
 * senders for India. A spoofed lookalike (alerts@hdfc-bank.net) is NOT on
 * the list and can only ever land in manual review.
 */
export const DEFAULT_ALLOWED_SENDERS = [
  'alerts@hdfcbank.com',
  'no-reply@hdfcbank.com',
  'alerts@axisbank.com',
  'no-reply@axisbank.com',
  'alerts@icicibank.com',
  'no-reply@icicibank.com',
  'alerts@sbi.co.in',
  'no-reply@paytm.com',
  'noreply@phonepe.com',
  'no-reply@ybl.com',
  'alerts@kotak.com',
  'no-reply@kotak.com',
] as const;

export function allowedSenders(): Set<string> {
  const env = process.env.GMAIL_ALLOWED_SENDERS;
  const list = env && env.trim()
    ? env.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    : DEFAULT_ALLOWED_SENDERS;
  return new Set(list);
}

/**
 * BE-024 fix — parse the RFC 8601 Authentication-Results header Gmail's
 * receiving MX stamps on delivered mail, e.g.:
 *
 *   mx.google.com spf=pass (sender IP is 1.2.3.4) smtp.mailfrom=hdfcbank.com;
 *     dkim=pass header.d=hdfcbank.com header.s=default;
 *     dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=hdfcbank.com
 *
 * A spoofed/forwarded mail without these passes (or without the header at
 * all — e.g. an injected draft) must NEVER be eligible for auto-confirm:
 * the allowlist alone only proves the From DISPLAY value, which the sender
 * controls. PURE — unit-tested alongside the parser.
 */
export interface EmailAuthResults {
  /** `spf=pass` token present. */
  spf: 'pass' | 'fail' | 'missing';
  /** `dkim=pass` token present (any header.d). */
  dkim: 'pass' | 'fail' | 'missing';
  /** `dmarc=pass` token present; 'missing' when the receiver reports none. */
  dmarc: 'pass' | 'fail' | 'missing';
}

export function parseAuthenticationResults(headerValue: string | undefined | null): EmailAuthResults {
  const v = (headerValue ?? '').toLowerCase();
  if (!v) return { spf: 'missing', dkim: 'missing', dmarc: 'missing' };
  const token = (mech: string): 'pass' | 'fail' | 'missing' => {
    // `mech=pass` or `mech=hardfail`/`mech=fail`/`mech=softfail` — any
    // non-pass verdict is a fail for gating purposes.
    const m = v.match(new RegExp(`\\b${mech}=([a-z]+)`));
    if (!m) return 'missing';
    return m[1] === 'pass' ? 'pass' : 'fail';
  };
  return { spf: token('spf'), dkim: token('dkim'), dmarc: token('dmarc') };
}

/**
 * BE-024 gate — SPF AND DKIM must PASS for a mail to be eligible for
 * auto-confirm (DMARC pass is required when the receiver reports it).
 * A spoofed sender fails at least SPF/DKIM → manual review, never auto-pay.
 */
export function authenticationPassesForAutoConfirm(
  results: EmailAuthResults,
): boolean {
  if (results.spf !== 'pass') return false;
  if (results.dkim !== 'pass') return false;
  if (results.dmarc === 'fail') return false;
  return true;
}
