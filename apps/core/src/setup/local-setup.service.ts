import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { chmod, mkdir, readFile, rm, writeFile } from 'fs/promises';
import * as path from 'path';
import { Injectable } from '@nestjs/common';
import { SubscriptionTier } from '@eduscola/contracts';
import { deploymentMode, localDataDir, LoggerService } from '@eduscola/bus';
import { Database } from '../database/database.service';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';
import { PluginRuntime } from '../plugins/plugin-runtime.service';
import { ProvisioningService } from '../tenancy/provisioning.service';

/**
 * First boot of a local installation.
 *
 * The database is the authority: setup is open only while `users` is empty,
 * and it closes as soon as the first account exists. A one-time token file
 * (mode 0600, under LOCAL_DATA_DIR) must be presented with the request, so
 * reaching the port is not enough to claim the installation. The file is
 * removed when setup succeeds.
 *
 * Cloud mode does not create a token and does not accept completion.
 * The first local school is given LOCAL_SUBSCRIPTION_TIER (default
 * enterprise) because a local installation has no subscription service.
 * Bundled plugins are entitled so the school can turn them on offline;
 * only the usual starter set is activated.
 */

const SETUP_LOCK = 842611037;

export interface LocalSetupStatus {
  deployment: 'cloud' | 'local';
  setupRequired: boolean;
  completed: boolean;
}

export interface CompleteLocalSetupInput {
  setupToken: string;
  institutionName: string;
  institutionCode: string;
  adminEmail: string;
  passwordHash: string;
  userId: string;
  adminFullName?: string;
  timezone?: string;
  orgType?: string;
  country?: string;
  language?: string;
}

@Injectable()
export class LocalSetupService {
  private readonly log;

  constructor(
    private readonly db: Database,
    private readonly repo: ControlPlaneRepo,
    private readonly provisioning: ProvisioningService,
    private readonly runtime: PluginRuntime,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('local-setup');
  }

  tokenFile(): string {
    return path.join(localDataDir(), 'setup-token');
  }

  async status(): Promise<LocalSetupStatus> {
    if (deploymentMode() !== 'local') {
      return { deployment: 'cloud', setupRequired: false, completed: true };
    }
    const completed = (await this.repo.countAccounts()) > 0;
    return { deployment: 'local', setupRequired: !completed, completed };
  }

  /**
   * Create the token file when setup is still open. Returns its path, or
   * null when an account already exists (any leftover token is removed).
   * The token value is not logged.
   */
  async ensureSetupToken(): Promise<string | null> {
    if (deploymentMode() !== 'local') return null;
    const file = this.tokenFile();
    if ((await this.repo.countAccounts()) > 0) {
      await rm(file, { force: true });
      return null;
    }
    await mkdir(path.dirname(file), { recursive: true, mode: 0o750 });
    try {
      const existing = (await readFile(file, 'utf8')).trim();
      if (existing.length >= 32) {
        await this.restrict(file);
        return file;
      }
    } catch {
      // No token yet.
    }
    const token = randomBytes(32).toString('hex');
    await writeFile(file, `${token}\n`, { mode: 0o600 });
    await this.restrict(file);
    this.log.info('first-run setup token written', { file });
    return file;
  }

  async complete(input: CompleteLocalSetupInput): Promise<{ tenantId: string; userId: string; role: string }> {
    if (deploymentMode() !== 'local') throw new Error('local setup is not available');
    // Completion is the authority. A leftover or missing token must not turn a
    // finished installation into "try again"; the caller gets the same 409.
    if ((await this.repo.countAccounts()) > 0) throw new Error('setup is already complete');
    const token = input.setupToken.trim();
    if (!(await this.tokenMatches(token))) throw new Error('setup token is invalid');
    const institutionName = input.institutionName.trim();
    const institutionCode = input.institutionCode.trim().toLowerCase();
    const adminEmail = input.adminEmail.trim().toLowerCase();
    if (institutionName.length < 2 || institutionName.length > 160) throw new Error('institution name is required');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) throw new Error('admin email is invalid');
    if (!input.passwordHash || input.passwordHash.length < 20) throw new Error('password hash is required');
    if (!input.userId) throw new Error('user id is required');

    const tier = this.localTier();
    return this.db.withClient(async (client) => {
      await client.query('SELECT pg_advisory_lock($1::bigint)', [SETUP_LOCK]);
      try {
        if ((await this.repo.countAccounts()) > 0) throw new Error('setup is already complete');
        // Re-check the token under the lock. A concurrent request cannot both pass.
        if (!(await this.tokenMatches(token))) throw new Error('setup token is invalid');
        const created = await this.provisioning.createTenantWithAdmin({
          tenantName: institutionName,
          tenantCode: institutionCode,
          email: adminEmail,
          passwordHash: input.passwordHash,
          userId: input.userId,
          userFullName: input.adminFullName,
          timezone: input.timezone,
          orgType: input.orgType,
          country: input.country,
          language: input.language,
        });
        await this.repo.updateSubscription(created.tenantId, tier);
        for (const manifest of this.runtime.registeredPlugins()) {
          await this.repo.grantEntitlement(created.tenantId, manifest.entitlement);
        }
        // The first administrator is created by the person holding the token,
        // on a machine that may have no mail server. Mark the address verified
        // so sign-in does not wait on an email that cannot be delivered.
        await this.db.controlQuery(
          `UPDATE users SET email_verified = true, email_verified_at = now() WHERE id = $1`,
          [created.userId],
        );
        await rm(this.tokenFile(), { force: true });
        const marker = path.join(localDataDir(), 'setup-complete.json');
        await writeFile(
          marker,
          JSON.stringify({ completedAt: new Date().toISOString(), tenantId: created.tenantId, userId: created.userId }),
          { mode: 0o640 },
        );
        this.log.info('local setup completed', { tenantId: created.tenantId, userId: created.userId });
        return created;
      } finally {
        await client.query('SELECT pg_advisory_unlock($1::bigint)', [SETUP_LOCK]);
      }
    });
  }

  private localTier(): SubscriptionTier {
    const tier = (process.env.LOCAL_SUBSCRIPTION_TIER ?? 'enterprise').trim();
    if (tier !== 'starter' && tier !== 'professional' && tier !== 'enterprise') {
      throw new Error('LOCAL_SUBSCRIPTION_TIER must be starter, professional, or enterprise');
    }
    return tier;
  }

  private async tokenMatches(provided: string): Promise<boolean> {
    let expected = '';
    try {
      expected = (await readFile(this.tokenFile(), 'utf8')).trim();
    } catch {
      return false;
    }
    if (!provided || !expected) return false;
    const a = createHash('sha256').update(provided).digest();
    const b = createHash('sha256').update(expected).digest();
    return timingSafeEqual(a, b);
  }

  private async restrict(file: string): Promise<void> {
    try {
      await chmod(file, 0o600);
    } catch {
      // Best effort. The Windows scripts tighten the ACL.
    }
  }
}
