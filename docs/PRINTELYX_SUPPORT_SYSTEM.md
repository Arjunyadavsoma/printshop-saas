# PRINTELYX SUPPORT SYSTEM

P0 support implementation record (this session). Status: **live in dev,
ships with the next production deploy**.

## 1. Canonical support configuration

`src/lib/customer/support-config.ts` — env-driven, hide-when-unset:

| Env | Purpose | Behavior when unset |
|---|---|---|
| `NEXT_PUBLIC_SUPPORT_EMAIL` | mailto: links on /contact, /help, order pages | Control hidden |
| `NEXT_PUBLIC_SUPPORT_WHATSAPP` | wa.me links (international format, digits only) | Control hidden |

No fabricated addresses are ever rendered (`support@printshop.local` class
bugs are impossible by construction). **Owner action required**: set the
two env values in the Vercel project to publish the channels.

## 2. Ticketing

- **Model** `SupportTicket` (prisma/schema.prisma): public `ticketRef`
  (`PX-SUP-<6 base32>`, crypto-random), `accessToken` (128-bit hex, shown
  ONCE at submission), contact fields, category, optional orderRef,
  subject/description, status, internalNote, timestamps.
- **Customer surface** `/contact`: form (name, email, phone?, category,
  orderRef?, subject, description ≥20 chars) + honeypot; status check
  requires ref **and** access token. One-time token card after submit.
- **APIs**:
  - `POST /api/v1/support/tickets` — 5 per 10 min per IP; zod-validated;
    honeypot rejects bots.
  - `GET  /api/v1/support/tickets?ref&token` — 20 per 5 min; **generic
    404** on any mismatch (no existence disclosure; enumeration-resistant).
  - `GET  /api/v1/admin/support/tickets?status` — withAdminAuth.
  - `PATCH /api/v1/admin/support/tickets/[ref]` — status + internal note,
    audit-logged (`support.ticket.status_changed`).
- **Admin inbox** `/admin/support` (Operations → Support Tickets): filter
  by status, advance lifecycle, contact info + order ref visible; the
  customer access token is never returned to admins.
- **Statuses**: open → in_progress → waiting_customer → resolved → closed.

## 3. Production deployment

`scripts/ensure-support-ticket-tables.sql` (idempotent CREATE TABLE IF NOT
EXISTS + indexes), executed by `scripts/vercel-build.sh` on the next
deploy — same pattern as every other ensure-* table script.

## 4. Deliberate limitations (honest)

- **No email notifications yet** — no provider is configured. The success
  card says an operator will still see the ticket; this stays true because
  the admin inbox reads the database directly.
- **No attachments** — secure attachment handling (type/size limits,
  malware scanning, private storage) is future work; the form accepts text
  only by design.
- **No SLA timers** — status timestamps exist; automated escalation is
  future work.

## 5. Verified this session [BR]

Create/lookup/honeypot/validation via API; full browser form flow
("Ticket received" card with ref + one-time code); admin page compiles and
loads (2FA-gated live data, code-verified).
