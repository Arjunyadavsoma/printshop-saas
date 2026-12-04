import type { AuditLog } from '@platform/core/domain';
import { BaseRepository } from './base.repository';

interface AuditLogRow {
  id: string;
  shopId: string | null;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata: string; // JSON string
  ip: string | null;
  createdAt: Date;
}

export class AuditLogRepository extends BaseRepository<AuditLogRow> {
  /** Append an audit entry. Never throws — audit must never break the flow. */
  async log(input: {
    shopId?: string | null;
    userId?: string | null;
    action: string;
    entityType: string;
    entityId: string;
    metadata?: Record<string, unknown>;
    ip?: string | null;
  }): Promise<void> {
    try {
      await this.insertOne({
        id: crypto.randomUUID(),
        shopId: input.shopId ?? null,
        userId: input.userId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        metadata: JSON.stringify(input.metadata ?? {}),
        ip: input.ip ?? null,
        createdAt: new Date(),
      } as AuditLogRow);
    } catch {
      // Swallow — auditing is best-effort.
    }
  }

  async findByShop(shopId: string, limit = 50): Promise<AuditLog[]> {
    const rows = await this.findMany({ shopId }, { limit, order: ['createdAt', 'desc'] });
    return rows.map((r) => ({
      id: r.id,
      shopId: r.shopId,
      userId: r.userId,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      metadata: this.parseJson(r.metadata),
      ip: r.ip,
      createdAt: r.createdAt,
    }));
  }

  /** Find audit entries by action name (used by tests to verify metadata). */
  async findByAction(action: string, limit = 50): Promise<AuditLog[]> {
    const rows = await this.findMany({ action }, { limit, order: ['createdAt', 'desc'] });
    return rows.map((r) => ({
      id: r.id,
      shopId: r.shopId,
      userId: r.userId,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      metadata: this.parseJson(r.metadata),
      ip: r.ip,
      createdAt: r.createdAt,
    }));
  }

  /** Find audit entries for a specific entity (e.g. an order). Tenant-scoped. */
  async findByEntity(shopId: string, entityId: string, limit = 100): Promise<AuditLog[]> {
    const rows = await this.findMany(
      { shopId, entityId },
      { limit, order: ['createdAt', 'desc'] },
    );
    return rows.map((r) => ({
      id: r.id,
      shopId: r.shopId,
      userId: r.userId,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      metadata: this.parseJson(r.metadata),
      ip: r.ip,
      createdAt: r.createdAt,
    }));
  }

  /** List recent audit entries across ALL shops (admin only). */
  async listRecent(limit = 50): Promise<AuditLog[]> {
    const rows = await this.findMany({}, { limit, order: ['createdAt', 'desc'] });
    return rows.map((r) => this.toEntry(r));
  }

  /**
   * Paged audit listing for the admin Audit Logs view (Phase D.4), with an
   * ACTION-PREFIX filter (e.g. `admin.` matches admin.permission.denied and
   * admin.reauth.*; `auth.` matches logins) plus the total matching count
   * for honest pagination.
   *
   * The filter shape ({ action: { startsWith } }) is Prisma syntax that the
   * in-memory adapter mirrors for provider parity. Prefix semantics are
   * intentionally case-SENSITIVE: audit actions are all-lowercase by
   * convention, and a case-insensitive match here would only invite
   * confusion (e.g. 'Order.' ≠ 'order.').
   */
  async listPage(opts: {
    actionPrefix?: string;
    limit: number;
    offset: number;
  }): Promise<{ entries: AuditLog[]; total: number }> {
    const filter =
      opts.actionPrefix && opts.actionPrefix.trim()
        ? { action: { startsWith: opts.actionPrefix.trim() } }
        : {};
    const [rows, total] = await Promise.all([
      this.findMany(filter, { limit: opts.limit, offset: opts.offset, order: ['createdAt', 'desc'] }),
      this.countWhere(filter),
    ]);
    return { entries: rows.map((r) => this.toEntry(r)), total };
  }

  /** Map a raw row to the domain shape (metadata JSON parsed defensively). */
  private toEntry(r: AuditLogRow): AuditLog {
    return {
      id: r.id,
      shopId: r.shopId,
      userId: r.userId,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      metadata: this.parseJson(r.metadata),
      ip: r.ip,
      createdAt: r.createdAt,
    };
  }
}
