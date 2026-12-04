import { BaseRepository } from './base.repository';
import { NotFoundError } from '@platform/core/errors';

/**
 * PlatformSetting rows (Phase D.5 stub).
 *
 * A flat key→value store for platform-level configuration: feature flags
 * (SUBSCRIPTIONS_ENABLED — Phase E gates the catalogue on it), rollout
 * switches, operational knobs. NOT a secrets store (see the schema comment:
 * values render verbatim in the admin console). Every mutation is audited
 * by the route layer with before/after values; the repository itself stays
 * side-effect-free so tests can drive it directly.
 */
export interface PlatformSettingRow {
  key: string;
  value: string;
  updatedAt: Date;
}

export class PlatformSettingRepository extends BaseRepository<PlatformSettingRow> {
  constructor() {
    super('platformSetting');
  }

  /** All settings ordered by key (stable rendering in the admin UI). */
  async listAll(): Promise<PlatformSettingRow[]> {
    return this.findMany({}, { order: ['key', 'asc'] });
  }

  async findByKey(key: string): Promise<PlatformSettingRow | null> {
    return this.findOne({ key });
  }

  /**
   * Insert-or-update one setting. Returns the persisted row plus whether a
   * row already existed (so the route's audit entry can record a true
   * create vs update). Key is the primary key — the adapter's insert throws
   * on a duplicate, so the upsert branches explicitly instead of relying on
   * a database-specific ON CONFLICT.
   */
  async upsert(input: { key: string; value: string }): Promise<{ row: PlatformSettingRow; existed: boolean }> {
    const existing = await this.findByKey(input.key);
    if (existing) {
      const [updated] = await this.updateWhere({ key: input.key }, {
        value: input.value,
        updatedAt: new Date(),
      });
      return { row: updated ?? { ...existing, value: input.value, updatedAt: new Date() }, existed: true };
    }
    const row = await this.insertOne({
      key: input.key,
      value: input.value,
      updatedAt: new Date(),
    });
    return { row, existed: false };
  }

  /** Delete one setting; throws NotFoundError when the key is absent (the
   * admin UI should not offer deletion for keys that do not exist). */
  async deleteByKey(key: string): Promise<void> {
    const deleted = await this.deleteWhere({ key });
    if (deleted === 0) throw new NotFoundError(`Platform setting '${key}' not found`);
  }
}
