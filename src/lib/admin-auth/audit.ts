/**
 * Audit trail for the admin authentication chain.
 *
 * Every security-relevant event is recorded in the platform's existing
 * AuditLog table (action prefix `admin_auth.`):
 *
 *   admin_auth.login.success / failed / locked
 *   admin_auth.otp.verified / failed / replayed
 *   admin_auth.backup.redeemed / reuse_rejected
 *   admin_auth.enroll.started / completed
 *   admin_auth.session.issued / logout
 *   admin_auth.password.rotated / provisioned
 *   admin_auth.legacy_rejected (shared login route blocking admin identity)
 *
 * NEVER logged (hard rule enforced by convention + review): passwords,
 * OTP codes, backup codes, TOTP secrets, provisioning URIs, session
 * cookie values. Metadata carries only counters, purposes and reasons.
 *
 * AuditLogRepository.log is best-effort by design (never throws), so a
 * broken audit sink cannot take down the login flow.
 */

import { repos } from '@/lib/repositories';

export type AdminAuthAction =
  | 'admin_auth.login.success'
  | 'admin_auth.login.failed'
  | 'admin_auth.login.locked'
  | 'admin_auth.otp.verified'
  | 'admin_auth.otp.failed'
  | 'admin_auth.otp.replayed'
  | 'admin_auth.backup.redeemed'
  | 'admin_auth.backup.reuse_rejected'
  | 'admin_auth.enroll.started'
  | 'admin_auth.enroll.completed'
  | 'admin_auth.session.issued'
  | 'admin_auth.logout'
  | 'admin_auth.password.rotated'
  | 'admin_auth.provisioned'
  | 'admin_auth.legacy_rejected';

export async function logAdminAuthEvent(
  action: AdminAuthAction,
  input: {
    userId?: string | null;
    ip?: string | null;
    metadata?: Record<string, unknown>;
  } = {},
): Promise<void> {
  await repos.audit.log({
    shopId: null,
    userId: input.userId ?? null,
    action,
    entityType: 'admin_auth',
    entityId: input.userId ?? 'anonymous',
    metadata: input.metadata ?? {},
    ip: input.ip ?? null,
  });
}
