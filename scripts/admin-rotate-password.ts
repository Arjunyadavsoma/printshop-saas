/**
 * Operator script: EXPLICIT admin password rotation (offline path).
 *
 *   ADMIN_NEW_PASSWORD='...' bun run admin:rotate-password
 *
 * Use when the administrator is locked out or the password must be rotated
 * outside the app (the in-app path is POST /api/v1/admin-auth/rotate-password).
 * The new password is read from the ENVIRONMENT — never from argv, so it
 * cannot leak into shell history. Revokes every active admin session and
 * rotates with the platform's PBKDF2-SHA256 hasher.
 *
 * Exit codes: 0 = rotated · 1 = misconfiguration.
 */
import { rotateAdminPassword } from '../src/lib/admin-auth/provision';
import { getAuthorizedAdminEmail } from '../src/lib/admin-auth/identity';
import { repos } from '../src/lib/repositories';
import { getContainer } from '../src/lib/container';

async function main() {
  const email = getAuthorizedAdminEmail();
  const newPassword = process.env.ADMIN_NEW_PASSWORD;

  if (!newPassword) {
    console.error(
      '[admin:rotate-password] ADMIN_NEW_PASSWORD is not set.\n' +
        '                         Run: ADMIN_NEW_PASSWORD="<new strong password>" bun run admin:rotate-password',
    );
    process.exit(1);
  }

  const user = await repos.users.findByEmail(email);
  if (!user) {
    console.error(
      `[admin:rotate-password] ✗ no administrator account exists for ${email}.\n` +
        '                         Run `bun run admin:provision` first.',
    );
    process.exit(1);
  }

  // Touch the container so the auth adapter is initialized.
  getContainer();

  const result = await rotateAdminPassword({ userId: user.id, newPassword });
  if (!result.ok) {
    console.error(`[admin:rotate-password] ✗ ${result.reason}`);
    process.exit(1);
  }
  console.log(`[admin:rotate-password] ✓ password rotated for ${email}.`);
  console.log(`                         revoked sessions: ${result.revokedSessions}`);
  console.log('                         All admin sessions were invalidated — sign in again.');
  process.exit(0);
}

void main();
