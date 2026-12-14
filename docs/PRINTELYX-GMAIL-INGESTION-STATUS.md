# Gmail Ingestion Status

## Verdict: IMPLEMENTED (Phase 13 [SPEC] closed — blueprint execution, 2026-12-14)

## What EXISTS now (end-to-end)
- Google OAuth 2.0 flow (connect/callback/disconnect/status routes) — S-8 hardened
  (cookie-state exact match: the shopId half is bound to the nonce, replayed
  codes with swapped shopId are rejected).
- Refresh token AES-256-GCM encrypted storage (ShopGmailConnection table).
- **Gmail API client** (src/lib/payments/gmail-client.ts) — listMessages (search)
  + getMessage (headers + decoded text body), 15 s timeouts, no retries (cron
  re-runs are the retry).
- **Bank-alert parser** (src/lib/payments/gmail-parser.ts) — amount (paise,
  integer), UTR (12-digit, labelled or sole-bare; ambiguous → null), receiving
  VPA, credit/debit classification, sender allowlist (GMAIL_ALLOWED_SENDERS
  env with default bank/UPI alert senders). 26 unit tests.
- **Reconciliation engine** (src/lib/payments/gmail-reconciliation.ts):
  refresh token → search 3-day window (bounded 25 messages/sync) → parse →
  PaymentEvidence INSERT (dedup: (sourceType,externalId) per Gmail message,
  transactionRef per UTR) → auto-confirm ONLY when ALL rules hold
  (allowlisted sender + credit + parsed UTR + exact paise amount + receiving
  VPA == shop's upiId + exactly ONE awaiting_payment match), else
  processingStatus='pending' (manual-review bucket). Auto-confirm reuses the
  manual-verify path: atomic conditional transition awaiting_payment → paid
  (deterministic txnId gmail-<utr> — UNIQUE paymentTxnId catches replays),
  audit log, then idempotent enqueuePaidOrderPrint.
- **Cron route** GET /api/v1/cron/gmail-sync (CRON_SECRET bearer, fail-closed)
  — scheduled every 30 min in vercel.json.
- PaymentEvidence table + ensure-gmail-reconciliation-tables.sql (both unique
  indexes enforced).

## Deliberate non-goals / notes
- No full email bodies stored — structured fields + Gmail message id only
  (redactedMetadata carries from/flags, never raw text).
- Gmail push watch (historyId streaming) is not wired — polling is the mode;
  watchExpiration column stays null.
- manual-review UI surface = the existing payments/payment-verification
  pages (evidence rows land as pending for the shopkeeper's eyes).

## Gaps that remain
- The ShopGmailConnection historyCursor is written by the connection flow but
  the poller's dedup is message-id-based (idempotent re-scan of the 3-day
  window) rather than cursor-based — acceptable at 25-message/30-min batches.
