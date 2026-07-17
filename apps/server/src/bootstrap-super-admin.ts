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
  const email = (args.find((a) => !a.startsWith('--')) ?? process.env.SUPER_ADMIN_EMAIL ?? '').trim();
  if (!email) {
    console.error('Usage: npm run bootstrap:super-admin -- <email> [--revoke]');
    process.exit(1);
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    const repo = app.get(ControlPlaneRepo);
    const user = await repo.getUserByEmail(email);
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
