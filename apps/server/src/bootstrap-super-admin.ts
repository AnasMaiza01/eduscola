import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule, loadDotenv, ControlPlaneRepo } from '@eduscola/core';

/* eslint-disable no-console */
/**
 * Grant (or revoke) the platform-owner flag on an EXISTING user account.
 *
 * This is the ONLY supported way to create a super admin — registration never
 * sets is_super_admin. Run it against the control plane with the user's email:
 *
 *   npm run bootstrap:super-admin -- someone@example.com
 *   npm run bootstrap:super-admin -- someone@example.com --revoke
 *
 * The user must already exist (sign them up in the normal app first). The flag
 * takes effect on their NEXT login, since it is copied into the JWT at sign-in.
 */
async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const args = process.argv.slice(2);
  const revoke = args.includes('--revoke');
  const school = args.find((a) => a.startsWith('--school='))?.slice('--school='.length).trim() || null;
  const email = (args.find((a) => !a.startsWith('--')) ?? process.env.SUPER_ADMIN_EMAIL ?? '').trim();
  if (!email) {
    console.error('Usage: npm run bootstrap:super-admin -- <email> [--school=<code>] [--revoke]');
    process.exit(1);
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    const repo = app.get(ControlPlaneRepo);
    // One account per school: name the school when the address has several.
    const accounts = (await repo.listAccountsByEmail(email)).filter((u) => !school || u.tenant_id === school);
    if (accounts.length > 1) {
      console.error(`✗ "${email}" has an account in several schools: ${accounts.map((u) => u.tenant_id).join(', ')}. Add --school=<code>.`);
      process.exitCode = 1;
      return;
    }
    const user = accounts[0];
    if (!user) {
      console.error(`✗ No user found with email "${email}". Sign them up in the app first.`);
      process.exitCode = 1;
      return;
    }
    const ok = await repo.setSuperAdmin(user.id, !revoke);
    if (!ok) {
      console.error('✗ Update failed.');
      process.exitCode = 1;
      return;
    }
    console.log(
      `✓ ${email} (id ${user.id}) is ${revoke ? 'NO LONGER' : 'NOW'} a platform super admin.\n` +
        `  They must sign out and back in for it to take effect.`,
    );
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
