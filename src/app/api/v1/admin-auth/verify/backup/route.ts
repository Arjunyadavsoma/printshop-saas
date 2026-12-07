import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { ValidationError } from '@platform/core/errors';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';
import { consumeChallenge, markTotpSuccess, redeemBackupCode } from '@/lib/admin-auth/store';
import { logAdminAuthEvent } from '@/lib/admin-auth/audit';
import { normalizeBackupCode } from '@/lib/admin-auth/store';
import { establishAdminSession, failOtpAttempt, resolveChallenge } from '@/lib/admin-auth/flow';

const BackupSchema = z.object({
  challengeToken: z.string().min(10).max(2000),
  code: z.string().min(6).max(20),
});

/**
 * POST /api/v1/admin-auth/verify/backup — STEP 2 via a backup code.
 *
 * Backup codes are stored as SHA-256 hashes and redeemed ATOMICALLY
 * (single-use): the redeem is a conditional UPDATE, so a concurrent or
 * repeated submission of the same code loses by construction.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const container = getContainer();
    await rateLimit(container.cache, rateKey(req, 'admin-auth-backup'), 15, 60);

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return fail(toAppError(new ValidationError('Request body must be valid JSON: { "challengeToken", "code" }.')));
    }
    const body = BackupSchema.parse(raw);
    const ip = req.headers.get('x-forwarded-for') ?? null;

    const ctx = await resolveChallenge(body.challengeToken, 'verify');
    const normalized = normalizeBackupCode(body.code);

    const redeemed = await redeemBackupCode(ctx.userId, normalized);
    if (!redeemed) {
      // Unknown code OR an already-consumed one — same generic answer
      // outside; the audit trail distinguishes for the operator.
      await failOtpAttempt({ ctx, reason: 'backup-invalid', ip });
    }

    await consumeChallenge(ctx.challenge.id);
    await markTotpSuccess(ctx.userId, 0); // clears failure counters; N/A for codes
    await logAdminAuthEvent('admin_auth.backup.redeemed', {
      userId: ctx.userId,
      ip,
      metadata: { stage: 'step2', method: 'backup-code' },
    });
    await logAdminAuthEvent('admin_auth.session.issued', {
      userId: ctx.userId,
      ip,
      metadata: { method: 'backup-code' },
    });

    return await establishAdminSession({ userId: ctx.userId, req });
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
