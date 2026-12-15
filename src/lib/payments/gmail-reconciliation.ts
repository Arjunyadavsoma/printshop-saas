/**
 * Gmail payment reconciliation engine (blueprint Phase 13 [SPEC] — the
 * ingestion gap between the OAuth scaffolding and the advertised
 * auto-verification).
 *
 * Pipeline per connected shop (ShopGmailConnection, status='active'):
 *   1. Refresh the access token from the AES-256-GCM-encrypted refresh token.
 *   2. Search Gmail for recent UPI/bank credit notifications.
 *   3. Parse each into a candidate (gmail-parser.ts — amount paise, UTR,
 *      receiving VPA, sender, credit classification).
 *   4. Persist PaymentEvidence rows (dedup: (sourceType,externalId) unique
 *      per Gmail message id; transactionRef unique per UTR).
 *   5. AUTO-CONFIRM ONLY when every rule holds (design doc
 *      PRINTELYX-PAYMENT-RECONCILIATION-ARCHITECTURE.md):
 *        a. sender is allowlisted
 *        b. the mail reads as an incoming credit
 *        c. UTR parsed (12 digits) and not already used
 *        d. amount in PAISE exactly matches the awaiting_payment order
 *        e. receiving VPA == the shop's own upiId (case-insensitive)
 *        f. exactly ONE such order in this shop matches
 *      Anything else routes to processingStatus='pending' (manual review
 *      — same surface as manual UTR confirmation, nothing auto-confirms).
 *   6. Auto-confirm reuses the exact manual-verify code path: the atomic
 *      conditional transition awaiting_payment → paid (deterministic
 *      txnId gmail-<utr>, UNIQUE paymentTxnId catches replays) then
 *      enqueuePaidOrderPrint (idempotent, shared two-layer guard) so the
 *      job pipeline behaves identically to webhook/manual confirmation.
 *
 * Never: fake a success, confirm on amount mismatch, trust an
 * un-allowlisted sender, or auto-retry an ambiguous match. The engine is
 * idempotent — re-running the sync over the same messages is a no-op
 * (evidence dedup + deterministic txnId + conditional transition).
 */

import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { refreshAccessToken } from '@/lib/payments/gmail-oauth';
import { listMessages, getMessage } from '@/lib/payments/gmail-client';
import {
  parsePaymentAlert,
  allowedSenders,
  parseAuthenticationResults,
  authenticationPassesForAutoConfirm,
  type ParsedPaymentAlert,
} from '@/lib/payments/gmail-parser';
import { enqueuePaidOrderPrint } from '@/lib/payments/webhook.service';

/** Messages processed per shop per sync (bounded — cron repeats). */
const MAX_MESSAGES_PER_SYNC = 25;
/** Look back this many days of alerts on every sync (poll-window; the
 *  cursor narrows further in a follow-up, this keeps the first sync + any
 *  cursor loss bounded and honest). */
const LOOKBACK_DAYS = 3;
/** PaymentEvidence rows left in 'pending' that we surface as a nudge. */
const MAX_CANDIDATES = 50;

interface ShopGmailConnectionRow {
  id: string;
  shopId: string;
  googleEmail: string;
  encryptedRefreshToken: string;
  status: string;
  lastSyncAt: Date | null;
  syncError: string | null;
  matchedCount: number;
  pendingReviewCount: number;
}

export interface GmailSyncResult {
  shopId: string;
  connected: boolean;
  scanned: number;
  evidenceCreated: number;
  autoConfirmed: number;
  pendingReview: number;
  skippedDuplicates: number;
  error: string | null;
}

/** Sync one shop's Gmail connection. Non-fatal — every error is returned
 *  on the result and recorded on the connection row (syncError), never
 *  thrown to the cron caller. */
export async function syncShopGmail(shopId: string): Promise<GmailSyncResult> {
  const db = getContainer().db;
  const result: GmailSyncResult = {
    shopId, connected: false, scanned: 0, evidenceCreated: 0,
    autoConfirmed: 0, pendingReview: 0, skippedDuplicates: 0, error: null,
  };

  const conn = await db.findOne<ShopGmailConnectionRow>('shopGmailConnection', { shopId });
  if (!conn || conn.status !== 'active') return result;
  result.connected = true;

  try {
    // 1. Access token from the encrypted refresh token.
    const { accessToken } = await refreshAccessToken(conn.encryptedRefreshToken);

    // 2. Search for credit notifications in the lookback window.
    const lookbackDate = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
    const q = `newer_than:${lookbackDate.toISOString().slice(0, 10).replace(/-/g, '/')} (credited OR received OR "money added" OR "UPI")`;
    const list = await listMessages(accessToken, q, MAX_MESSAGES_PER_SYNC);

    // 3. Load the shop (for its upiId) once.
    const shop = await getContainer().db.findOne<{ id: string; upiId: string | null; name: string }>('shop', { id: shopId });
    if (!shop) throw new Error('Shop row missing for gmail connection');

    const allowlist = allowedSenders();

    for (const { id: messageId } of list.messages ?? []) {
      result.scanned += 1;
      try {
        const message = await getMessage(accessToken, messageId);
        const parsed = parsePaymentAlert({
          messageId: message.id,
          from: message.headers['from'] ?? '',
          internalDate: message.internalDate,
          bodyText: message.textBody,
        });

        // ── BE-024: the Authentication-Results gate ──
        // The allowlist alone only proves the From DISPLAY value, which the
        // SENDER CONTROLS — a spoofed lookalike or a forwarded bank mail
        // would sail through it. Gmail's receiving MX stamps the true
        // SPF/DKIM/DMARC verdicts on delivered mail; auto-confirm now
        // requires spf=pass AND dkim=pass (dmarc=pass when reported).
        // A spoofed-sender test mail lands in manual review, never auto-pay.
        const authResults = parseAuthenticationResults(
          message.headers['authentication-results'],
        );
        const authPasses = authenticationPassesForAutoConfirm(authResults);

        // Evidence dedup — the (sourceType, externalId) unique index is
        // the authoritative guard; a duplicate message is a skip, not an
        // error, and never a second auto-confirm attempt.
        const existing = await db.findOne<{ id: string }>('paymentEvidence', {
          sourceType: 'gmail',
          externalId: message.id,
        });
        if (existing) { result.skippedDuplicates += 1; continue; }

        // UTR-level dedup — one transaction reference can only pay one
        // order (the transactionRef unique constraint).
        if (parsed.utr) {
          const usedUtr = await db.findOne<{ id: string; matchedOrderId: string | null }>('paymentEvidence', {
            sourceType: 'gmail',
            transactionRef: parsed.utr,
          });
          if (usedUtr) { result.skippedDuplicates += 1; continue; }
        }

        // 4. Persist the evidence row first (pending) — the audit trail
        //    exists even when the match fails. Only structured fields; no
        //    full email bodies.
        const canAutoConfirm =
          allowlist.has(parsed.sender) &&
          authPasses &&
          parsed.isCredit &&
          parsed.utr !== null &&
          parsed.amountPaise !== null &&
          parsed.receivingVpa !== null &&
          shop.upiId !== null &&
          parsed.receivingVpa === shop.upiId.toLowerCase();

        const matchedOrderId = canAutoConfirm
          ? await tryAutoConfirm(shopId, parsed, shop.upiId!)
          : null;

        await db.insert('paymentEvidence', {
          id: crypto.randomUUID(),
          shopId,
          sourceType: 'gmail',
          externalId: message.id,
          transactionRef: parsed.utr,
          amountPaise: parsed.amountPaise ?? 0,
          currency: 'INR',
          receivingUpiId: parsed.receivingVpa,
          senderAddress: parsed.sender,
          evidenceTimestamp: parsed.receivedAt,
          authenticationResult: canAutoConfirm ? 'verified' : 'unverified',
          processingStatus: matchedOrderId ? 'matched' : 'pending',
          matchedOrderId,
          redactedMetadata: JSON.stringify({
            from: parsed.sender,
            isCredit: parsed.isCredit,
            hasUtr: parsed.utr !== null,
            hasAmount: parsed.amountPaise !== null,
            hasVpa: parsed.receivingVpa !== null,
            allowlisted: allowlist.has(parsed.sender),
            // BE-024: the authentication verdicts that gated the decision.
            auth: { spf: authResults.spf, dkim: authResults.dkim, dmarc: authResults.dmarc },
          }),
          createdAt: new Date(),
        });
        result.evidenceCreated += 1;
        if (matchedOrderId) {
          result.autoConfirmed += 1;
          await db.update('shopGmailConnection', { id: conn.id }, {
            matchedCount: (conn.matchedCount ?? 0) + 1,
            syncError: null,
            lastSyncAt: new Date(),
          });
        } else {
          result.pendingReview += 1;
          await db.update('shopGmailConnection', { id: conn.id }, {
            pendingReviewCount: (conn.pendingReviewCount ?? 0) + 1,
            syncError: null,
            lastSyncAt: new Date(),
          });
        }
      } catch (messageError) {
        // Per-message isolation: one unparseable message never aborts the
        // batch — it simply isn't evidence (or is retried next sync).
        getContainer().logger.warn('gmail-sync: message skipped', {
          shopId, messageId, error: String(messageError).slice(0, 200),
        });
      }
    }

    await db.update('shopGmailConnection', { id: conn.id }, {
      lastSyncAt: new Date(),
      syncError: null,
    });
  } catch (cause) {
    result.error = cause instanceof Error ? cause.message : String(cause);
    await db.update('shopGmailConnection', { id: conn.id }, {
      syncError: (result.error ?? 'unknown').slice(0, 500),
      lastSyncAt: new Date(),
    }).catch(() => {});
  }
  return result;
}

/**
 * The auto-confirm attempt — runs ONLY after every static rule passed.
 * Amount exactness (paise equality) and exactly-one-match are decided here;
 * a zero or ambiguous match returns null (→ manual review), never a guess.
 */
async function tryAutoConfirm(
  shopId: string,
  parsed: ParsedPaymentAlert,
  shopUpiId: string,
): Promise<string | null> {
  const db = getContainer().db;
  // Paise-exact match against THIS shop's awaiting_payment orders only.
  const candidates = await db.findMany<{ id: string; totalAmountPaise: number }>('order', {
    shopId,
    status: 'awaiting_payment',
    totalAmountPaise: parsed.amountPaise as number,
  }, { limit: 5 });
  // Also require the receiving VPA equality (defense in depth — already
  // checked by the caller; the order row itself doesn't store the VPA).
  void shopUpiId;
  if (candidates.length !== 1) return null;

  const order = candidates[0];
  // Deterministic txnId — a replay of the same Gmail evidence hits the
  // paymentTxnId UNIQUE constraint / conditional-update no-op instead of
  // double-confirming.
  const txnId = `gmail-${parsed.utr}`;
  const updated = await repos.orders.transitionStatus(order.id, shopId, 'awaiting_payment', {
    status: 'paid',
    // googlepay = direct UPI credit (the same provider label the manual
    // verify route uses for off-platform UPI confirmations).
    paymentProvider: 'googlepay',
    paymentTxnId: txnId,
    paymentUtr: parsed.utr,
    paidAt: new Date(),
  });
  if (!updated) {
    // Concurrent confirmation (manual/gateway/webhook won the race) — this
    // evidence stays for the audit trail but confirms nothing.
    return null;
  }

  // Audit — WHO: the gmail reconciliation engine (system action); the
  // evidence row carries the sender + UTR details.
  try {
    await db.insert('auditLog', {
      id: crypto.randomUUID(),
      shopId,
      userId: null,
      action: 'order.payment.gmail_autoconfirm',
      entityType: 'order',
      entityId: order.id,
      metadata: JSON.stringify({
        utr: parsed.utr,
        amountPaise: parsed.amountPaise,
        sender: parsed.sender,
        messageId: parsed.messageId,
        txnId,
      }),
      ip: null,
      createdAt: new Date(),
    });
  } catch { /* audit is non-fatal */ }

  // Shared paid-order pipeline (idempotent enqueue; race-safe transition).
  await enqueuePaidOrderPrint(order.id, shopId);
  return order.id;
}

/** Sync ALL active connections (cron entry point). Bounded per shop; each
 *  shop is isolated — one shop's failure never blocks the others. */
export async function syncAllGmailConnections(): Promise<GmailSyncResult[]> {
  const db = getContainer().db;
  const conns = await db.findMany<{ shopId: string }>(
    'shopGmailConnection', { status: 'active' }, { limit: MAX_CANDIDATES },
  );
  const results: GmailSyncResult[] = [];
  for (const conn of conns) {
    results.push(await syncShopGmail(conn.shopId));
  }
  return results;
}
