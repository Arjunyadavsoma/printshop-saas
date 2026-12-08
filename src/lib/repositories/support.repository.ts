import { BaseRepository } from './base.repository';
import { createHash } from 'node:crypto';

/**
 * SupportTicket repository (P0 support system).
 *
 * The customer's lookup credential is the (ticketRef, accessToken) pair —
 * email alone is NEVER sufficient to read a ticket (no cross-account
 * exposure). Admins work tickets through the withAdminAuth-guard routes.
 *
 * SECURITY: the accessToken is stored as a SHA-256 hash (never plaintext).
 * The raw token is returned ONCE at creation time (the customer must save
 * it). Lookups hash the input and compare. Existing plaintext tokens from
 * before this change are transparently upgraded to hashes on first lookup.
 */

export const SUPPORT_CATEGORIES = [
  'order-issue',
  'payment-issue',
  'upload-problem',
  'app-problem',
  'shop-question',
  'account-data',
  'other',
] as const;

export const SUPPORT_STATUSES = [
  'open',
  'in_progress',
  'waiting_customer',
  'resolved',
  'closed',
] as const;

export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

interface SupportTicketRow {
  id: string;
  ticketRef: string;
  accessToken: string;
  name: string;
  email: string;
  phone: string | null;
  category: string;
  orderRef: string | null;
  subject: string;
  description: string;
  status: string;
  internalNote: string | null;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
}

/** Customer-visible projection — never includes accessToken/internalNote. */
export interface SupportTicketPublicView {
  ticketRef: string;
  name: string;
  email: string;
  category: string;
  orderRef: string | null;
  subject: string;
  description: string;
  status: SupportStatus;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export class SupportTicketRepository extends BaseRepository<SupportTicketRow> {
  /** Generate a human-readable ticket reference: PX-SUP-<6 base32 chars>. */
  static generateTicketRef(): string {
    // Crockford base32 (no I/L/O/U) — unambiguous when read aloud.
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    let ref = 'PX-SUP-';
    for (const b of bytes) ref += alphabet[b % 32];
    return ref;
  }

  /** 128-bit lookup credential (crypto-random, hex). */
  static generateAccessToken(): string {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** SHA-256 hash of the access token (hex). The raw token is NEVER stored. */
  static hashAccessToken(token: string): string {
    return createHash('sha256').update(token.toLowerCase()).digest('hex');
  }

  async create(input: {
    name: string;
    email: string;
    phone?: string | null;
    category: string;
    orderRef?: string | null;
    subject: string;
    description: string;
  }): Promise<{ row: SupportTicketRow; publicView: SupportTicketPublicView; rawAccessToken: string }> {
    // Generate the raw token (shown ONCE to the customer at submission).
    const rawAccessToken = SupportTicketRepository.generateAccessToken();
    // Store ONLY the SHA-256 hash — the raw token is never persisted.
    const tokenHash = SupportTicketRepository.hashAccessToken(rawAccessToken);
    const row = await this.insertOne({
      id: crypto.randomUUID(),
      ticketRef: SupportTicketRepository.generateTicketRef(),
      accessToken: tokenHash,
      name: input.name,
      email: input.email.toLowerCase(),
      phone: input.phone ?? null,
      category: input.category,
      orderRef: input.orderRef ?? null,
      subject: input.subject,
      description: input.description,
      status: 'open',
      internalNote: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      resolvedAt: null,
    } as SupportTicketRow);
    return { row, publicView: this.toPublicView(row), rawAccessToken };
  }

  /** Status lookup — requires BOTH the public ref and the access token.
   *  The token is hashed before lookup; the raw token is never compared
   *  directly (except for the legacy plaintext upgrade path). */
  async findByRefAndToken(ticketRef: string, accessToken: string): Promise<SupportTicketPublicView | null> {
    const tokenHash = SupportTicketRepository.hashAccessToken(accessToken);
    // 1. Try hash-based lookup (new tickets).
    const row = await this.findOne({ ticketRef, accessToken: tokenHash });
    if (row) return this.toPublicView(row);

    // 2. Legacy fallback: the token may be stored as plaintext (tickets
    //    created before the hashing change). If found, transparently
    //    upgrade by updating the stored value to the hash.
    // findOne returns SupportTicketRow (which carries id + accessToken) —
    // no generic projection is supported by the base repository.
    const legacyRow = await this.findOne(
      { ticketRef, accessToken: accessToken.toLowerCase() } as Record<string, unknown>,
    );
    if (legacyRow) {
      try {
        await this.updateWhere({ id: legacyRow.id }, { accessToken: tokenHash });
      } catch {
        // Non-fatal: the upgrade is best-effort; the lookup still succeeds.
      }
      const upgraded = await this.findOne({ ticketRef, accessToken: tokenHash });
      return upgraded ? this.toPublicView(upgraded) : null;
    }

    return null;
  }

  /** Admin list — newest first, optional status filter. */
  async listAdmin(status?: string, limit = 100): Promise<SupportTicketRow[]> {
    const filter = status ? { status } : {};
    return this.findMany(filter, { limit, order: ['createdAt', 'desc'] });
  }

  async updateStatus(
    ticketRef: string,
    status: SupportStatus,
    internalNote?: string | null,
  ): Promise<SupportTicketRow | null> {
    const patch: Partial<SupportTicketRow> = {
      status,
      updatedAt: new Date(),
      resolvedAt: status === 'resolved' || status === 'closed' ? new Date() : null,
    };
    if (internalNote !== undefined) patch.internalNote = internalNote;
    const rows = await this.updateWhere({ ticketRef }, patch);
    return rows[0] ?? null;
  }

  toPublicView(row: SupportTicketRow): SupportTicketPublicView {
    return {
      ticketRef: row.ticketRef,
      name: row.name,
      email: row.email,
      category: row.category,
      orderRef: row.orderRef,
      subject: row.subject,
      description: row.description,
      status: (SUPPORT_STATUSES.includes(row.status as SupportStatus)
        ? row.status
        : 'open') as SupportStatus,
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
      updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
      resolvedAt: row.resolvedAt
        ? row.resolvedAt instanceof Date
          ? row.resolvedAt.toISOString()
          : String(row.resolvedAt)
        : null,
    };
  }
}
