/**
 * Operator script: provision (or re-assert) the single authorized admin.
 *
 *   bun run admin:provision
 *
 * Reads ADMIN_EMAIL (default: the authorized platform owner) and
 * PRINTELYX_ADMIN_INITIAL_PASSWORD from the environment. Idempotent:
 *   - creates the admin on first run (hashing the initial password),
 *   - never overwrites an existing password on later runs,
 *   - refuses to run with a missing/weak secret (no default password).
 *
 * Exit codes: 0 = provisioned or already present · 1 = misconfiguration.
 */
import { provisionAdminAccount } from '../src/lib/admin-auth/provision';
import { getAdminUsername, getAuthorizedAdminEmail } from '../src/lib/admin-auth/identity';

async function main() {
  const email = getAuthorizedAdminEmail();
  const username = getAdminUsername();
  console.log(`[admin:provision] authorized admin email: ${email}`);
  if (username) console.log(`[admin:provision] username alias:       ${username}`);
  else console.log('[admin:provision] username alias:       (none — set ADMIN_USERNAME to enable)');

  if (!process.env.PRINTELYX_ADMIN_INITIAL_PASSWORD) {
    console.error(
      '\n[admin:provision] PRINTELYX_ADMIN_INITIAL_PASSWORD is not set.\n' +
        '                       For safety no account is created or modified.\n' +
        '                       Set it in the deployment environment (a strong secret,\n' +
        '                       at least 12 characters with letters and numbers) and re-run.',
    );
    process.exit(1);
  }

  const result = await provisionAdminAccount();
  switch (result.status) {
    case 'created':
      console.log('[admin:provision] ✓ administrator account created.');
      console.log('                       Next: sign in at /admin/login and complete the');
      console.log('                       Microsoft Authenticator enrollment.');
      break;
    case 'exists':
      console.log('[admin:provision] ✓ administrator already present — nothing changed.');
      console.log('                       (Passwords are never reset by provisioning.)');
      break;
    case 'weak-secret':
      console.error(
        '[admin:provision] ✗ PRINTELYX_ADMIN_INITIAL_PASSWORD does not meet the policy\n' +
          '                       (at least 12 characters, letters and numbers). Nothing changed.',
      );
      process.exit(1);
      break;
    default:
      console.error(`[admin:provision] ✗ ${result.status}: ${'message' in result ? result.message : ''}`);
      process.exit(1);
  }
  process.exit(0);
}

void main();
