import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok, created } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';

/** Key format: SCREAMING_SNAKE feature-flag style (SUBSCRIPTIONS_ENABLED),
 * validated so typos surface at the boundary instead of silently creating
 * unread settings. */
const SettingKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[A-Z][A-Z0-9_]*$/, 'Key must be SCREAMING_SNAKE_CASE (e.g. SUBSCRIPTIONS_ENABLED)');

const GetSettingsQuerySchema = z.object({
  /** Optional key prefix filter (e.g. `SUBSCRIPTIONS`). */
  prefix: z.string().trim().max(120).optional(),
});

const PutSettingSchema = z.object({
  key: SettingKeySchema,
  value: z.string().max(2000),
});

/**
 * GET /api/v1/admin/settings?prefix= — list platform settings
 * (Phase D.5 stub, permission `settings.read`).
 *
 * The PlatformSetting table is the feature-flag store Phase E gates the
 * subscription catalogue on (SUBSCRIPTIONS_ENABLED). Values are returned
 * VERBATIM (parsing is per-key, at the consumption site) — an empty list is
 * an honest empty state, never fabricated defaults.
 */
export const GET = withAdminPermission('settings.read', async (req: NextRequest) => {
  const params = GetSettingsQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  const all = await repos.platformSettings.listAll();
  // Local const so the prefix narrowing survives into the filter callback
  // (TS does not narrow captured optional properties across closures).
  const prefix = params.prefix?.trim();
  const settings = prefix ? all.filter((s) => s.key.startsWith(prefix)) : all;
  return ok({
    settings: settings.map((s) => ({
      key: s.key,
      value: s.value,
      updatedAt: s.updatedAt,
    })),
    total: settings.length,
  });
});

/**
 * PUT /api/v1/admin/settings — create or update ONE platform setting
 * (Phase D.5 stub, permission `settings.write`).
 *
 * Upsert semantics: the key is the identity; `existed=false` in the audit
 * metadata distinguishes creation from update. The audit entry records the
 * BEFORE and AFTER values (the spec's before/after discipline for every
 * admin mutation). Deletion is deliberately NOT offered in v1 — flags
 * default to absent, so "off" is representable as a value without a
 * destructive endpoint.
 */
export const PUT = withAdminPermission('settings.write', async (req: NextRequest, principal) => {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError(
      'Request body must be valid JSON: { "key": "…", "value": "…" }.',
      'VALIDATION_ERROR',
      400,
    );
  }
  const body = PutSettingSchema.parse(raw);

  const existing = await repos.platformSettings.findByKey(body.key);
  const { row, existed } = await repos.platformSettings.upsert(body);

  // Audit BEFORE the response — a settings change is a platform mutation
  // (feature flags can gate whole subsystems), so the trail must record
  // who flipped what, from which value to which.
  await repos.audit.log({
    shopId: null,
    userId: principal.userId,
    action: 'admin.settings.upsert',
    entityType: 'platformSetting',
    entityId: row.key,
    metadata: {
      key: row.key,
      before: existing?.value ?? null,
      after: row.value,
      created: !existed,
    },
    ip: req.headers.get('x-forwarded-for') ?? null,
  });

  return existed ? ok({ setting: { key: row.key, value: row.value, updatedAt: row.updatedAt } })
    : created({ setting: { key: row.key, value: row.value, updatedAt: row.updatedAt } });
});
