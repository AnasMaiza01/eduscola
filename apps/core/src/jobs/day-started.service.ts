import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { EventBus, LoggerService } from '@eduscola/bus';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';

/**
 * Tells every active school, once a day, that a day has started (`platform.day.started`).
 *
 * Core knows nothing of what a plugin does with it (payments announces the fees that fall due).
 * The last day told is kept in memory: a restart tells the same day again, so a subscriber must
 * treat a repeat as harmless.
 */
@Injectable()
export class DayStartedService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log;
  private timer: NodeJS.Timeout | null = null;
  private readonly told = new Map<string, string>();

  constructor(
    private readonly repo: ControlPlaneRepo,
    private readonly bus: EventBus,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('day-started');
  }

  onApplicationBootstrap(): void {
    const every = Number(process.env.DAY_STARTED_CHECK_MS ?? 15 * 60_000);
    if (!Number.isFinite(every) || every <= 0) return;
    this.timer = setInterval(() => void this.tick().catch((e) => this.log.warn('day tick failed', { message: (e as Error).message })), every);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Publish the day to each active school that has not heard of it yet. Returns how many were told. */
  async tick(now = new Date()): Promise<number> {
    const date = now.toISOString().slice(0, 10);
    let count = 0;
    for (const tenant of await this.repo.listTenants()) {
      if (tenant.deleted_at || tenant.is_suspended || this.told.get(tenant.id) === date) continue;
      try {
        await this.bus.publish({ type: 'platform.day.started', version: 1, tenantId: tenant.id, source: 'core', payload: { date } });
        this.told.set(tenant.id, date);
        count++;
      } catch (e) {
        // One school's failure must not cost the others their day; the next check retries it.
        this.log.warn('day not announced', { tenantId: tenant.id, message: (e as Error).message });
      }
    }
    return count;
  }
}
